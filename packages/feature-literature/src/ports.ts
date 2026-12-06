import type { BaseContext, Ports } from '@libre/contracts'
import { listStoredPapers, getPaper as readPaper } from './db/papers'
import { searchSources } from './tools/search'

/**
 * The real papers and search ports. Other areas read papers through these; they never see the
 * per-source ids or a source key.
 */
export function createPorts(base: BaseContext): Partial<Ports> {
  return {
    papers: {
      async getPaper(id) {
        return readPaper(base.db, id)
      },
      async listPapers(filter) {
        return listStoredPapers(base.db, filter)
      },
    },
    search: {
      async searchPapers(q) {
        const result = await searchSources(
          { db: base.db, secret: base.secret, settings: base.settings },
          { text: q.text, yearFrom: q.yearFrom, yearTo: q.yearTo, limit: q.limit ?? 20 },
        )
        return result.papers
      },
    },
  }
}
