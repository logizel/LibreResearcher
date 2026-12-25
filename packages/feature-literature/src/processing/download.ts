import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { AppSettings, Paper, SecretId } from '@libre/contracts'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { lit_Papers } from '../db/schema'
import { coreClient } from '../sources/core'
import { createSourceHttp, sourceHttp } from '../sources/http'
import type { SourceContext, SourceHttp } from '../sources/types'
import { unpaywallLookup } from '../sources/unpaywall'

const MAX_BYTES = 60 * 1024 * 1024

export interface DownloadContext {
  db: BetterSQLite3Database
  /** The project folder that holds `pdfs/`. */
  projectDir: string
  secret(id: SecretId): string | null
  settings: AppSettings
  fetch?: typeof globalThis.fetch
  http?: SourceHttp
  signal?: AbortSignal
  progress?(message: string): void
}

export interface DownloadResult {
  /** Path inside the project folder, or null when no free PDF was found. */
  path: string | null
  /** A short reason for a failure. Never contains a URL or a key. */
  reason?: string
}

interface EuropePmcAnswer {
  resultList?: {
    result?: {
      fullTextUrlList?: {
        fullTextUrl?: { url?: string | null; documentStyle?: string | null }[]
      }
    }[]
  }
}

function sourceContext(ctx: DownloadContext): SourceContext {
  return {
    http: ctx.http ?? (ctx.fetch ? createSourceHttp({ fetch: ctx.fetch }) : sourceHttp()),
    secret: ctx.secret,
    settings: ctx.settings,
    signal: ctx.signal,
    progress: ctx.progress,
  }
}

function cleanArxivId(id: string): string {
  return id.replace(/^arxiv:/i, '').trim()
}

async function europePmcPdf(pmid: string, source: SourceContext): Promise<string | null> {
  const query = encodeURIComponent(`EXT_ID:${pmid} AND SRC:MED`)
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${query}&format=json&resultType=core`
  const data = await source.http.get<EuropePmcAnswer>('pubmed', url, { signal: source.signal })
  for (const result of data.resultList?.result ?? []) {
    for (const entry of result.fullTextUrlList?.fullTextUrl ?? []) {
      if (entry.documentStyle === 'pdf' && entry.url) return entry.url
    }
  }
  return null
}

async function corePdf(paper: Paper, source: SourceContext): Promise<string | null> {
  if (!source.secret('core')) return null
  const hits = await coreClient.search(
    { text: paper.doi ?? paper.title, limit: 5, signal: source.signal },
    source,
  )
  const wantedTitle = paper.title.trim().toLowerCase()
  const hit = hits.find(
    (candidate) =>
      (paper.doi !== undefined && candidate.doi === paper.doi) ||
      candidate.title.trim().toLowerCase() === wantedTitle,
  )
  return hit?.oaPdfUrl ?? null
}

/** Every place a free PDF of this paper may live, best first. Lookup errors are skipped. */
async function candidateUrls(ctx: DownloadContext, paper: Paper): Promise<string[]> {
  const source = sourceContext(ctx)
  const urls: string[] = []
  const tryOne = async (lookup: () => Promise<string | null | undefined>) => {
    try {
      const url = await lookup()
      if (url) urls.push(url)
    } catch {
      // A source that cannot answer must not stop the next one.
    }
  }

  if (paper.arxivId) urls.push(`https://arxiv.org/pdf/${cleanArxivId(paper.arxivId)}`)
  if (paper.pmid) await tryOne(() => europePmcPdf(paper.pmid as string, source))
  if (paper.doi) {
    await tryOne(async () => (await unpaywallLookup(paper.doi as string, source))?.pdfUrl)
  }
  if (paper.oaPdfUrl) urls.push(paper.oaPdfUrl)
  await tryOne(() => corePdf(paper, source))

  return [...new Set(urls)]
}

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-'
}

async function fetchPdf(ctx: DownloadContext, url: string): Promise<Uint8Array> {
  const doFetch = ctx.fetch ?? globalThis.fetch
  const res = await doFetch(url, { redirect: 'follow', signal: ctx.signal })
  if (!res.ok) throw new Error(`The PDF download failed with HTTP ${res.status}`)
  const announced = Number(res.headers.get('content-length') ?? 0)
  if (announced > MAX_BYTES) throw new Error('The PDF is larger than 60 MB')
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength > MAX_BYTES) throw new Error('The PDF is larger than 60 MB')
  if (!isPdf(bytes)) throw new Error('The downloaded file is not a PDF')
  return bytes
}

/**
 * A failure reason that is safe to store and show: no address (it may hold a key in its query) and
 * at most 300 characters.
 */
export function safeReason(message: string): string {
  const clean = message.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<address>').trim()
  return clean.length > 300 ? `${clean.slice(0, 297)}...` : clean
}

/**
 * Find one free, legal PDF for a paper and save it as `pdfs/<paperId>.pdf`. It tries arXiv, PubMed
 * Central, Unpaywall, the source's own open-access link, then CORE. A paper that is already saved is
 * kept. Every failure is recorded on the paper row as `failed`, with a short reason.
 */
export async function downloadPdf(ctx: DownloadContext, paper: Paper): Promise<DownloadResult> {
  const row = ctx.db.select().from(lit_Papers).where(eq(lit_Papers.id, paper.id)).get()
  if (row?.pdfPath && fs.existsSync(path.join(ctx.projectDir, row.pdfPath))) {
    return { path: row.pdfPath }
  }

  let reason: string | undefined
  for (const url of await candidateUrls(ctx, paper)) {
    ctx.signal?.throwIfAborted()
    try {
      const bytes = await fetchPdf(ctx, url)
      const rel = path.join('pdfs', `${paper.id}.pdf`)
      await fsp.mkdir(path.join(ctx.projectDir, 'pdfs'), { recursive: true })
      await fsp.writeFile(path.join(ctx.projectDir, rel), bytes, { mode: 0o600 })
      ctx.db
        .update(lit_Papers)
        .set({ pdfPath: rel, pdfStatus: 'ok', updatedAt: Date.now() })
        .where(eq(lit_Papers.id, paper.id))
        .run()
      return { path: rel }
    } catch (error) {
      reason = safeReason(error instanceof Error ? error.message : 'The PDF download failed')
    }
  }

  ctx.db
    .update(lit_Papers)
    .set({ pdfPath: null, pdfStatus: 'failed', updatedAt: Date.now() })
    .where(eq(lit_Papers.id, paper.id))
    .run()
  return { path: null, reason: reason ?? 'No free PDF was found' }
}
