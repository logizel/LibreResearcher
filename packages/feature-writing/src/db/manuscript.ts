import { createHash } from 'node:crypto'
import {
  type Claim,
  type GapId,
  type Paper,
  type PaperId,
  type PassageId,
  type Ports,
  paperTitleKey,
} from '@libre/contracts'
import { coreProject } from '@libre/core'
import { asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { docText } from '../doc'
import { presetForVenue, type VenueProfile, VenueProfileSchema } from '../venues'
import { wr_Claims, wr_Paper, wr_Sections, wr_SectionVersions, wr_Venue } from './schema'

/** The project's name, topic and venue, as the researcher typed them. Read-only for this area. */
export function projectInfo(db: BetterSQLite3Database): {
  name: string
  topic: string
  venue: string
} {
  const row = db.select().from(coreProject).get()
  return { name: row?.name ?? 'Untitled', topic: row?.topic ?? '', venue: row?.venue ?? '' }
}

/** The venue profile: what the researcher saved, or the preset that fits the project's venue. */
export function loadVenue(db: BetterSQLite3Database): { profile: VenueProfile; saved: boolean } {
  const row = db.select().from(wr_Venue).where(eq(wr_Venue.id, 'current')).get()
  if (row) {
    const parsed = VenueProfileSchema.safeParse(row.profile)
    if (parsed.success) return { profile: parsed.data, saved: true }
  }
  return { profile: presetForVenue(projectInfo(db).venue), saved: false }
}

export function saveVenue(db: BetterSQLite3Database, profile: VenueProfile): void {
  const now = Date.now()
  db.insert(wr_Venue)
    .values({ id: 'current', profile, updatedAt: now })
    .onConflictDoUpdate({ target: wr_Venue.id, set: { profile, updatedAt: now } })
    .run()
}

/** The paper's own title and authors. Both are empty until the researcher writes them. */
export interface PaperDetails {
  title: string
  /** One entry per author, as printed, such as "Ada Lovelace (Analytical Engines)". */
  authors: string[]
}

export function loadPaper(db: BetterSQLite3Database): PaperDetails {
  const row = db.select().from(wr_Paper).where(eq(wr_Paper.id, 'current')).get()
  return { title: row?.title ?? '', authors: row?.authors ?? [] }
}

export function savePaper(db: BetterSQLite3Database, paper: PaperDetails): void {
  const set = { ...paper, updatedAt: Date.now() }
  db.insert(wr_Paper)
    .values({ id: 'current', ...set })
    .onConflictDoUpdate({ target: wr_Paper.id, set })
    .run()
}

export interface ManuscriptSectionData {
  id: Claim['sectionId']
  title: string
  /** The gap it was drafted for, or null for one the researcher added. */
  gapId?: GapId | null
  order: number
  version: number
  doc: unknown
  text: string
  claims: Claim[]
}

/** Every section in order, each with its newest version and its claims. */
export function loadManuscript(db: BetterSQLite3Database): ManuscriptSectionData[] {
  const sections = db
    .select()
    .from(wr_Sections)
    .orderBy(asc(wr_Sections.order), asc(wr_Sections.createdAt))
    .all()
  return sections.map((s) => {
    const latest = db
      .select()
      .from(wr_SectionVersions)
      .where(eq(wr_SectionVersions.sectionId, s.id))
      .orderBy(desc(wr_SectionVersions.version))
      .get()
    const claims = db
      .select()
      .from(wr_Claims)
      .where(eq(wr_Claims.sectionId, s.id))
      .orderBy(asc(wr_Claims.createdAt), asc(wr_Claims.id))
      .all()
      .map(
        (c): Claim => ({
          id: c.id,
          sectionId: c.sectionId,
          text: c.text,
          passageIds: c.passageIds,
          runIds: c.runIds,
          proofIds: c.proofIds,
          status: c.status,
        }),
      )
    const doc = latest?.doc ?? { type: 'doc', content: [] }
    return {
      id: s.id,
      title: s.title,
      gapId: s.gapId ?? null,
      order: s.order,
      version: latest?.version ?? 0,
      doc,
      text: docText(doc),
      claims,
    }
  })
}

/** A fingerprint of the manuscript: any saved edit changes it, so old final checks go stale. */
export function manuscriptHash(db: BetterSQLite3Database): string {
  const h = createHash('sha256')
  const sections = loadManuscript(db)
  h.update(`${JSON.stringify(loadPaper(db))}\n`)
  for (const s of sections) {
    h.update(`${s.id}:${s.version}:${s.title}\n`)
    for (const c of s.claims) h.update(`${c.id}:${c.status}\n`)
  }
  return h.digest('hex')
}

/** The sections' titles, compared without case or spaces around them. */
export const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The papers the manuscript cites, through the passages its claims cite, in order of first
 * citation. A passage that is gone or hidden cites nothing.
 */
export async function citedPapers(
  ports: Ports,
  sections: ManuscriptSectionData[],
  signal?: AbortSignal,
) {
  const paperOfPassage = new Map<PassageId, PaperId>()
  const order: PaperId[] = []
  for (const s of sections) {
    for (const c of s.claims) {
      for (const id of c.passageIds) {
        signal?.throwIfAborted()
        if (paperOfPassage.has(id)) continue
        const passage = await ports.passages.getPassage(id)
        if (!passage) continue
        paperOfPassage.set(id, passage.paperId)
        if (!order.includes(passage.paperId)) order.push(passage.paperId)
      }
    }
  }
  const loaded: Paper[] = []
  for (const id of order) {
    const paper = await ports.papers.getPaper(id)
    if (paper) loaded.push(paper)
  }
  // The library can hold one work twice, found by two sources. The references list it once: the
  // record with a DOI, if there is one, stands for both.
  const keysOf = (p: Paper) =>
    [p.doi ? `doi:${p.doi.toLowerCase()}` : null, paperTitleKey(p)].filter(
      (k): k is string => k !== null,
    )
  const ranked = [...loaded].sort((a, b) => Number(Boolean(b.doi)) - Number(Boolean(a.doi)))
  const owner = new Map<string, Paper>()
  const sameAs = new Map<PaperId, PaperId>()
  for (const p of ranked) {
    const first = keysOf(p)
      .map((k) => owner.get(k))
      .find(Boolean)
    const kept = first ?? p
    sameAs.set(p.id, kept.id)
    for (const k of keysOf(p)) if (!owner.has(k)) owner.set(k, kept)
  }
  for (const [passage, paper] of paperOfPassage) {
    paperOfPassage.set(passage, sameAs.get(paper) ?? paper)
  }
  // In the order of first citation, a merged work where either record was first cited.
  const byId = new Map(loaded.map((p) => [p.id, p]))
  const papers = [...new Set(loaded.map((p) => sameAs.get(p.id) ?? p.id))].flatMap(
    (id) => byId.get(id) ?? [],
  )
  return { papers, paperOfPassage }
}
