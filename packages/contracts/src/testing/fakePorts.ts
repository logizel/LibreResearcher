import type { PassageHit, Ports } from '../index'
import { fixtures } from './fixtures'

function countOccurrences(haystack: string, needle: string): number {
  if (needle === '') return 0
  let count = 0
  for (
    let i = haystack.indexOf(needle);
    i !== -1;
    i = haystack.indexOf(needle, i + needle.length)
  ) {
    count++
  }
  return count
}

/** Deterministic 8-dimension vector from a character hash. Equal texts give equal vectors. */
function hashEmbed(text: string): Float32Array {
  const v = new Float32Array(8)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    v[(code + i) % 8] += (code % 31) + 1
  }
  const norm = Math.hypot(...v)
  return norm === 0 ? v : v.map((x) => x / norm)
}

/** In-memory ports backed by `fixtures`. Pass overrides to replace individual ports. */
export function createFakePorts(overrides: Partial<Ports> = {}): Ports {
  const { papers, passages, runs, evidence, decisions, gaps, proofs } = fixtures
  const ports: Ports = {
    passages: {
      getPassage: async (id) => {
        const found = passages.find((p) => p.id === id)
        return found && !found.hiddenTextFlag ? found : null
      },
      // Follows the real port's rules: blank text finds nothing, and `limit` is kept to 8 to 15.
      searchPassages: async ({ text, limit, paperIds }) => {
        const needle = text.trim().toLowerCase()
        if (!needle) return []
        const hits: PassageHit[] = passages
          .filter((p) => !p.hiddenTextFlag)
          .filter((p) => !paperIds || paperIds.includes(p.paperId))
          .map((passage) => ({
            passage,
            score: countOccurrences(passage.text.toLowerCase(), needle),
          }))
          .filter((h) => h.score > 0)
          .sort((a, b) => b.score - a.score)
        return hits.slice(0, Math.min(15, Math.max(8, limit ?? 12)))
      },
      listPassages: async ({ paperIds, limit }) =>
        passages
          .filter((p) => !p.hiddenTextFlag)
          .filter((p) => !paperIds || paperIds.includes(p.paperId))
          .slice(0, limit ?? 500),
    },
    papers: {
      getPaper: async (id) => papers.find((p) => p.id === id) ?? null,
      listPapers: async (f) => {
        if (f?.included === undefined) return papers
        const included = new Set(
          decisions.filter((d) => d.decision === 'include').map((d) => d.paperId),
        )
        return papers.filter((p) => included.has(p.id) === f.included)
      },
      getBrief: async () => fixtures.brief,
      listSearchLog: async () => fixtures.searchLog,
    },
    evidence: {
      getConfirmedTable: async () => evidence.filter((c) => c.confirmed),
    },
    runs: {
      getRun: async (id) => runs.find((r) => r.id === id) ?? null,
      listRuns: async () => runs,
      getProof: async (id) => proofs.find((p) => p.id === id) ?? null,
      listProofs: async () => proofs,
    },
    search: {
      searchPapers: async ({ text, yearFrom, yearTo, limit }) => {
        const needle = text.toLowerCase()
        const found = papers
          .filter((p) => p.title.toLowerCase().includes(needle))
          .filter((p) => yearFrom === undefined || p.year >= yearFrom)
          .filter((p) => yearTo === undefined || p.year <= yearTo)
        return found.slice(0, limit ?? found.length)
      },
    },
    embed: {
      embed: async (texts) => texts.map(hashEmbed),
    },
    ideas: {
      getChosenGap: async () => gaps[0] ?? null,
      listGaps: async () => gaps,
    },
  }
  return { ...ports, ...overrides }
}
