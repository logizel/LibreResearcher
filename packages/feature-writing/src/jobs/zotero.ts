import { createHash } from 'node:crypto'
import { type ImportPapersJobInput, type JobHandler, type Paper, sharedJob } from '@libre/contracts'
import { z } from 'zod'
import { normalTitle } from '../checks/doi'
import { citedPapers, loadManuscript } from '../db/manuscript'

// Zotero sync through the Zotero web API (version 3), with the researcher's own key from the vault.
// The key goes only into the `Zotero-API-Key` header: never into a URL, a log, an error or the
// project. Push adds the paper's references to the Zotero library; pull imports the library's
// items into the project, where the literature area downloads and processes them.

export const ZoteroInputSchema = z.object({
  direction: z.enum(['push', 'pull']),
  /** For push: the papers the manuscript cites, or every included paper. */
  which: z.enum(['cited', 'included']).default('cited'),
})
export type ZoteroInput = z.input<typeof ZoteroInputSchema>

const API = 'https://api.zotero.org'
const BATCH = 50
const PAGE = 100

export interface ZoteroItemData {
  key?: string
  itemType: string
  title?: string
  creators?: { creatorType?: string; firstName?: string; lastName?: string; name?: string }[]
  date?: string
  DOI?: string
  publicationTitle?: string
  proceedingsTitle?: string
  conferenceName?: string
  repository?: string
  archiveID?: string
  abstractNote?: string
  url?: string
  extra?: string
}

type NewPaper = ImportPapersJobInput['papers'][number]

const SKIPPED_TYPES = new Set(['attachment', 'note', 'annotation'])

/** A Zotero item as a paper record, or null for notes, attachments and items without a title. */
export function fromZotero(d: ZoteroItemData): NewPaper | null {
  if (SKIPPED_TYPES.has(d.itemType) || !d.title?.trim()) return null
  const year = Number(d.date?.match(/\b(1[5-9]\d\d|20\d\d)\b/)?.[1] ?? 0)
  const authors = (d.creators ?? [])
    .filter((c) => !c.creatorType || c.creatorType === 'author')
    .map((c) => c.name?.trim() || [c.firstName, c.lastName].filter(Boolean).join(' ').trim())
    .filter(Boolean)
  const arxiv =
    d.archiveID?.match(/arxiv:\s*(\S+)/i)?.[1] ??
    d.extra?.match(/arxiv:\s*(\S+)/i)?.[1] ??
    d.url?.match(/arxiv\.org\/abs\/([^\s?#v]+)/i)?.[1]
  const pmid = d.extra?.match(/PMID:\s*(\d+)/i)?.[1]
  const doi = (d.DOI || d.extra?.match(/DOI:\s*(10\.\S+)/i)?.[1])?.trim().toLowerCase()
  const venue = d.publicationTitle || d.proceedingsTitle || d.conferenceName
  return {
    title: d.title.trim(),
    year,
    authors,
    ...(doi ? { doi } : {}),
    ...(arxiv ? { arxivId: arxiv } : {}),
    ...(pmid ? { pmid } : {}),
    ...(venue ? { venue } : {}),
    ...(d.abstractNote ? { abstract: d.abstractNote } : {}),
  }
}

function creator(author: string) {
  const a = author.trim()
  if (a.includes(',')) {
    const [lastName, firstName] = a.split(',', 2).map((s) => s.trim())
    return { creatorType: 'author', firstName: firstName ?? '', lastName: lastName ?? a }
  }
  const parts = a.split(/\s+/)
  if (parts.length === 1) return { creatorType: 'author', name: a }
  return {
    creatorType: 'author',
    firstName: parts.slice(0, -1).join(' '),
    lastName: parts[parts.length - 1] as string,
  }
}

/** A paper record as a new Zotero item. */
export function toZotero(p: Paper): ZoteroItemData {
  const common = {
    title: p.title,
    creators: p.authors.map(creator),
    date: p.year ? String(p.year) : '',
    abstractNote: p.abstract ?? '',
    url: p.doi ? `https://doi.org/${p.doi}` : p.arxivId ? `https://arxiv.org/abs/${p.arxivId}` : '',
    extra: [p.pmid ? `PMID: ${p.pmid}` : '', 'Added by LibreResearcher'].filter(Boolean).join('\n'),
  }
  if (!p.venue && p.arxivId) {
    return {
      itemType: 'preprint',
      ...common,
      repository: 'arXiv',
      archiveID: `arXiv:${p.arxivId}`,
      DOI: p.doi ?? '',
    }
  }
  if (p.venue && /conference|proceedings|workshop|symposium/i.test(p.venue)) {
    return { itemType: 'conferencePaper', ...common, proceedingsTitle: p.venue, DOI: p.doi ?? '' }
  }
  return {
    itemType: 'journalArticle',
    ...common,
    publicationTitle: p.venue ?? '',
    DOI: p.doi ?? '',
  }
}

export interface ZoteroDeps {
  fetch?: typeof fetch
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(signal.reason)
      },
      { once: true },
    )
  })

/** A small Zotero client. It waits when Zotero sends `Backoff` or `Retry-After`. */
export function zoteroClient(key: string, signal: AbortSignal, deps: ZoteroDeps = {}) {
  const doFetch = deps.fetch ?? fetch
  const sleep = deps.sleep ?? defaultSleep
  let waitUntil = 0

  async function call(
    pathAndQuery: string,
    init: { method?: string; body?: string; headers?: Record<string, string> } = {},
  ) {
    for (let attempt = 0; ; attempt++) {
      const wait = waitUntil - Date.now()
      if (wait > 0) await sleep(wait, signal)
      const res = await doFetch(`${API}${pathAndQuery}`, {
        method: init.method ?? 'GET',
        body: init.body,
        signal,
        headers: {
          'Zotero-API-Version': '3',
          'Zotero-API-Key': key,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
      })
      const backoff = Number(res.headers.get('Backoff') ?? 0)
      if (backoff > 0) waitUntil = Date.now() + backoff * 1000
      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        const retry = Number(res.headers.get('Retry-After') ?? 5)
        await sleep(Math.min(120, Math.max(1, retry)) * 1000, signal)
        continue
      }
      return res
    }
  }

  async function json<T>(pathAndQuery: string): Promise<{ body: T; headers: Headers }> {
    const res = await call(pathAndQuery)
    if (res.status === 403)
      throw new Error('Zotero refused the key. Check it in Settings, under Scholarly sources.')
    if (!res.ok) throw new Error(`Zotero answered ${res.status}`)
    return { body: (await res.json()) as T, headers: res.headers }
  }

  return {
    call,
    async userId(): Promise<number> {
      const { body } = await json<{
        userID?: number
        access?: { user?: { library?: boolean; write?: boolean } }
      }>('/keys/current')
      if (!body.userID) throw new Error('This Zotero key belongs to no user library')
      return body.userID
    },
    /** Every top-level item of the library. */
    async items(
      userId: number,
      onPage?: (n: number, total: number) => void,
    ): Promise<ZoteroItemData[]> {
      const out: ZoteroItemData[] = []
      for (let start = 0; ; start += PAGE) {
        signal.throwIfAborted()
        const { body, headers } = await json<{ data: ZoteroItemData }[]>(
          `/users/${userId}/items/top?format=json&limit=${PAGE}&start=${start}`,
        )
        out.push(...body.map((i) => i.data))
        const total = Number(headers.get('Total-Results') ?? out.length)
        onPage?.(out.length, total)
        if (body.length < PAGE || out.length >= total) return out
      }
    },
  }
}

/** Zotero accepts a write token of 32 letters and digits; the same token never writes twice. */
const writeToken = (seed: string) => createHash('sha256').update(seed).digest('hex').slice(0, 32)

interface Checkpoint {
  batches: number
}

export function createZoteroJob(deps: ZoteroDeps = {}): JobHandler<ZoteroInput> {
  return {
    type: 'writing.zotero',
    input: ZoteroInputSchema as z.ZodType<ZoteroInput>,
    limits: { maxMs: 30 * 60_000 },

    async run(ctx, raw) {
      const input = ZoteroInputSchema.parse(raw)
      const key = ctx.secret('zotero')
      if (!key) throw new Error('Add your Zotero API key in Settings, under Scholarly sources.')
      const zotero = zoteroClient(key, ctx.signal, deps)
      ctx.progress('Connecting to Zotero')
      const userId = await zotero.userId()
      const library = await zotero.items(userId, (n, total) =>
        ctx.progress(`Reading your Zotero library (${n} of ${total})`, { done: n, total }),
      )

      if (input.direction === 'pull') {
        const papers = library.flatMap((d) => fromZotero(d) ?? [])
        for (let i = 0; i < papers.length; i += 1000) {
          ctx.enqueue(
            `import:${i}`,
            sharedJob('literature.importPapers', {
              papers: papers.slice(i, i + 1000),
              origin: 'Zotero',
            }),
          )
        }
        ctx.audit({
          actor: 'system',
          action: 'zotero.pull',
          model: null,
          promptHash: null,
          detail: { items: library.length, papers: papers.length },
        })
        return { imported: papers.length }
      }

      const papers =
        input.which === 'cited'
          ? (await citedPapers(ctx.ports, loadManuscript(ctx.db), ctx.signal)).papers
          : await ctx.ports.papers.listPapers({ included: true })
      // Leave out what the library already has, by DOI or by title.
      const dois = new Set(library.map((d) => d.DOI?.toLowerCase()).filter(Boolean))
      const titles = new Set(library.map((d) => normalTitle(d.title ?? '')).filter(Boolean))
      const missing = papers.filter(
        (p) => !(p.doi && dois.has(p.doi.toLowerCase())) && !titles.has(normalTitle(p.title)),
      )

      const checkpoint = ctx.getCheckpoint<Checkpoint>() ?? { batches: 0 }
      let added = 0
      const failed: string[] = []
      for (let b = 0; b * BATCH < missing.length; b++) {
        const batch = missing.slice(b * BATCH, (b + 1) * BATCH)
        if (b < checkpoint.batches) continue
        ctx.signal.throwIfAborted()
        ctx.progress(`Adding papers to Zotero (${b * BATCH} of ${missing.length})`, {
          done: b * BATCH,
          total: missing.length,
        })
        const res = await zotero.call(`/users/${userId}/items`, {
          method: 'POST',
          body: JSON.stringify(batch.map(toZotero)),
          headers: { 'Zotero-Write-Token': writeToken(`${ctx.jobId}:${b}`) },
        })
        // 412: this token was used already, so the batch was written before a restart.
        if (res.status !== 412) {
          if (!res.ok) throw new Error(`Zotero answered ${res.status} when adding papers`)
          const body = (await res.json()) as {
            successful?: Record<string, unknown>
            failed?: Record<string, { message?: string }>
          }
          added += Object.keys(body.successful ?? {}).length
          for (const [i, f] of Object.entries(body.failed ?? {})) {
            failed.push(`${batch[Number(i)]?.title ?? i}: ${f.message ?? 'refused'}`)
          }
        }
        ctx.checkpoint({ batches: b + 1 })
      }
      ctx.audit({
        actor: 'system',
        action: 'zotero.push',
        model: null,
        promptHash: null,
        detail: {
          papers: papers.length,
          alreadyThere: papers.length - missing.length,
          added,
          failed,
        },
      })
      return { added, alreadyThere: papers.length - missing.length, failed: failed.length }
    },
  }
}

export const zoteroJob = createZoteroJob()
