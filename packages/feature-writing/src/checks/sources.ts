import type { PaperId, Passage, PassageId, Proof, Run } from '@libre/contracts'
import { describeSummary, limitNote, summarize } from '@libre/core'

// The project's own results as text, so the two checker models can read them like a passage.

/**
 * An experiment run as a source the two checker models can read: what changed and what it scored.
 * A claim about the project's own results cites runs, not papers, and is checked against them.
 */
export function runAsPassage(run: Run, opts: { setup?: boolean } = {}): Passage {
  // Every metric with the spread it was measured over, so a mean is never read as a exact result.
  const metrics = Object.entries(run.metrics)
    .map(([k, v]) => `${k} = ${describeSummary(summarize(run.samples?.[k] ?? [v]))}`)
    .join(', ')
  const change = run.methodDiff.trim().slice(0, 2000) || 'none; this is the baseline.'
  const lines = run.condition
    ? [
        `One condition of a controlled comparison of this project: ${run.condition}. Every condition ran on the same data and seeds, and each got the same number of settings to tune.`,
        `Metrics: ${metrics || 'none'}.`,
        limitNote(run.samples) ?? '',
        run.verdict ?? '',
      ]
    : [
        `An experiment run of this project. The experiment loop ${run.kept ? 'kept' : 'discarded'} its change after measuring both methods over every seed and testing whether the difference was larger than the swing between them.`,
        run.kept
          ? ''
          : 'It was not kept, so this run does not show an improvement over the method before it.',
        `Metrics: ${metrics || 'none'}.`,
        limitNote(run.samples) ?? '',
        run.verdict ? `The test: ${run.verdict}` : '',
        `Change to the method: ${change}`,
      ]
  if (run.setup && opts.setup !== false) {
    lines.push('How it was set up:', run.setup.summary, run.setup.scripts)
  }
  return {
    id: run.id as unknown as PassageId,
    paperId: 'experiment' as PaperId,
    section: 'Experiment run of this project',
    text: lines.filter(Boolean).join('\n'),
    page: 0,
    bbox: null,
    kind: 'text',
    hiddenTextFlag: false,
  }
}

/** The cited runs as sources. A setup that several of them share is written out only once. */
export function runsAsPassages(runs: Run[]): Passage[] {
  const shown = new Set<string>()
  return runs.map((run) => {
    const setup = !shown.has(run.setupId)
    shown.add(run.setupId)
    return runAsPassage(run, { setup })
  })
}

/**
 * A machine-checked theorem as a source. Whether it is true is settled: Lean's kernel checked the
 * proof. What the kernel cannot tell is whether the English sentence says what the Lean statement
 * says, so that is all the two models are asked.
 */
export function proofAsPassage(proof: Proof): Passage {
  return {
    id: proof.id as unknown as PassageId,
    paperId: 'theorem' as PaperId,
    section: 'Machine-checked theorem of this project',
    text: [
      `A theorem written in Lean ${proof.leanVersion} with Mathlib. The kernel of the Lean proof assistant accepted a complete proof of exactly this statement, so the theorem is true.`,
      'It supports a claim only when the claim says what the statement says: the same objects, the same conditions and the same conclusion. It does not support a claim that is more general, that leaves out one of its conditions, or that says the result is new or important.',
      `The statement of "${proof.theorem}":`,
      proof.statement,
    ].join('\n'),
    page: 0,
    bbox: null,
    kind: 'text',
    hiddenTextFlag: false,
  }
}

/** The Lean statement alone, to trace a claim's numbers: the words around it are not a source. */
export const statementAsPassage = (proof: Proof): Passage => ({
  ...proofAsPassage(proof),
  text: proof.statement,
})
