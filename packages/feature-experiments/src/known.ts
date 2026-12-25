import type { Gap, PaperId, Passage, Ports } from '@libre/contracts'

const PAPERS = 3
const PER_PAPER = 3
const FROM_LIBRARY = 4
const TEXT_CHARS = 1500

/** Words a paper's setup section uses, in any field where a model is trained or a method is run. */
const SETUP_WORDS =
  'experimental setup hyperparameters: model architecture, optimizer, learning rate, weight decay, initialization, batch size, number of steps, dataset size, train test split, seeds'

/**
 * How papers of the library ran experiments like the one a gap asks for: the papers the gap cites,
 * then the closest others. An agent that does not know this guesses settings, and a guess often
 * trains a model in which the effect never appears.
 */
export async function knownSetups(
  ports: Pick<Ports, 'passages' | 'papers'>,
  gap: Gap,
  signal: AbortSignal,
): Promise<string> {
  try {
    const cited = await Promise.all(gap.evidence.map((id) => ports.passages.getPassage(id)))
    const papers = [...new Set(cited.flatMap((p) => (p ? [p.paperId] : [])))].slice(0, PAPERS)
    const found = new Map<string, Passage>()
    const add = async (text: string, keep: number, paperIds?: PaperId[]) => {
      signal.throwIfAborted()
      const hits = await ports.passages.searchPassages({
        text,
        limit: 8,
        ...(paperIds ? { paperIds } : {}),
      })
      const fresh = hits.filter((h) => !found.has(h.passage.id)).slice(0, keep)
      for (const h of fresh) found.set(h.passage.id, h.passage)
    }
    for (const id of papers) await add(SETUP_WORDS, PER_PAPER, [id])
    await add(`${gap.description.slice(0, 300)} ${SETUP_WORDS}`, FROM_LIBRARY)

    const lines: string[] = []
    for (const p of found.values()) {
      const paper = await ports.papers.getPaper(p.paperId)
      const from = paper ? `"${paper.title}" (${paper.year}), page ${p.page}` : 'A paper'
      lines.push(`- ${from}: ${p.text.replace(/\s+/g, ' ').slice(0, TEXT_CHARS)}`)
    }
    return lines.join('\n')
  } catch {
    signal.throwIfAborted()
    // Only a help for the agent: the setup can be written without it.
    return ''
  }
}
