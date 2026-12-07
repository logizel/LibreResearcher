import type { JobContext, Passage, PassageId } from '@libre/contracts'
import { assembleContext } from '@libre/core'

/** At most this many passages go into one prompt, so a large table still fits a model. */
const MAX_PASSAGES = 80

export interface EvidenceContext {
  text: string
  /** Every passage id the model was shown. A cited id outside this set is dropped. */
  shown: Set<PassageId>
  cells: number
}

/**
 * The confirmed evidence table as the gap finder sees it: one line per paper, each cell with the id
 * of its passage, then the passages themselves. Hidden text never reaches a port, so never here.
 */
export async function evidenceContext(
  ctx: Pick<JobContext, 'ports' | 'signal'>,
  extra = '',
): Promise<EvidenceContext> {
  const cells = await ctx.ports.evidence.getConfirmedTable()
  const byPaper = new Map<string, typeof cells>()
  for (const cell of cells) {
    const list = byPaper.get(cell.paperId) ?? []
    list.push(cell)
    byPaper.set(cell.paperId, list)
  }

  const lines: string[] = []
  for (const [paperId, list] of byPaper) {
    ctx.signal.throwIfAborted()
    const paper = await ctx.ports.papers.getPaper(paperId as Passage['paperId'])
    const name = paper ? `${paper.title} (${paper.year})` : paperId
    const parts = list.map((c) => `${c.column}: ${c.value} [${c.passageId}]`)
    lines.push(`- ${name}: ${parts.join('; ')}`)
  }

  const ids = [...new Set(cells.map((c) => c.passageId))].slice(0, MAX_PASSAGES)
  const passages = await loadPassages(ctx, ids)
  const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined
  const inputs = [`### Evidence table\n${lines.join('\n')}`, extra].filter(Boolean).join('\n\n')
  return {
    text: assembleContext({ brief, inputs, passages }),
    shown: new Set(passages.map((p) => p.id)),
    cells: cells.length,
  }
}

export async function loadPassages(
  ctx: Pick<JobContext, 'ports' | 'signal'>,
  ids: PassageId[],
): Promise<Passage[]> {
  const passages: Passage[] = []
  for (const id of ids) {
    ctx.signal.throwIfAborted()
    const passage = await ctx.ports.passages.getPassage(id)
    if (passage) passages.push(passage)
  }
  return passages
}
