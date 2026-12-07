import { createHash } from 'node:crypto'
import type { Claim, PaperId, PassageId, Ports } from '@libre/contracts'
import { coreProject } from '@libre/core'
import { asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { docText } from '../doc'
import { presetForVenue, type VenueProfile, VenueProfileSchema } from '../venues'
import { wr_Claims, wr_Sections, wr_SectionVersions, wr_Venue } from './schema'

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

export interface ManuscriptSectionData {
  id: Claim['sectionId']
  title: string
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
          status: c.status,
        }),
      )
    const doc = latest?.doc ?? { type: 'doc', content: [] }
    return {
      id: s.id,
      title: s.title,
      order: s.order,
      version: latest?.version ?? 0,
      doc,
      text: docText(doc),
      claims,
    }
  })
}

/** A fingerprint of the manuscript: any saved edit changes it, so old final checks go stale. */
export function manuscriptHash(sections: ManuscriptSectionData[]): string {
  const h = createHash('sha256')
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
  const papers = []
  for (const id of order) {
    const paper = await ports.papers.getPaper(id)
    if (paper) papers.push(paper)
  }
  return { papers, paperOfPassage }
}
