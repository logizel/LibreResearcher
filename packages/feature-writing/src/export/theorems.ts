import type { Proof } from '@libre/contracts'
import { escapeMarkdown } from '../doc'

// The appendix with every theorem the paper cites, as Lean checked it. A reader can paste each one
// into Lean and check it again, without trusting this app or any model.

export const theoremNames = (proofs: Proof[]) =>
  new Map<string, string>(proofs.map((p, i) => [p.id, `Theorem A${i + 1}`]))

/** A code block whose fence is longer than any run of backticks in the code. */
function codeBlock(code: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}\n${code.trimEnd()}\n${fence}`
}

export function theoremAppendix(proofs: Proof[]): string {
  const names = theoremNames(proofs)
  return [
    '# Machine-checked theorems',
    'The kernel of the Lean proof assistant checked a complete proof of each theorem below. The proof replaces the missing one at the end of the statement.',
    ...proofs.flatMap((p) => [
      `## ${names.get(p.id)}: ${escapeMarkdown(p.theorem)}`,
      `Checked with Lean ${p.leanVersion} and Mathlib ${p.mathlibVersion}. ${
        p.axioms.length > 0
          ? `It rests on these axioms of Lean: ${p.axioms.map((a) => `\`${a}\``).join(', ')}.`
          : 'It rests on no axioms.'
      }`,
      'Statement:',
      codeBlock(p.statement),
      'Proof:',
      codeBlock(p.proof ?? ''),
    ]),
  ].join('\n\n')
}
