import type { SourceContext } from './types'

interface UnpaywallAnswer {
  best_oa_location?: { url_for_pdf?: string | null; url?: string | null } | null
}

/**
 * Ask Unpaywall for a free PDF of one DOI. It needs an email, so it does nothing until the
 * researcher sets one in Settings.
 */
export async function unpaywallLookup(
  doi: string,
  ctx: SourceContext,
): Promise<{ pdfUrl?: string; landingUrl?: string } | null> {
  const email = ctx.settings.unpaywallEmail
  if (!email) return null

  const url = `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`
  const data = await ctx.http.get<UnpaywallAnswer>('unpaywall', url, { signal: ctx.signal })
  const best = data.best_oa_location
  if (!best) return null
  return { pdfUrl: best.url_for_pdf ?? undefined, landingUrl: best.url ?? undefined }
}
