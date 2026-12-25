import { describeModelError, retryOnBadShape } from '@libre/core'
import { generateText, type LanguageModel, Output } from 'ai'
import { z } from 'zod'
import { LEAN_VERSION, MATHLIB_VERSION } from './versions'

export const ProverAnswerSchema = z.object({
  idea: z.string().optional().describe('The idea of the proof in one or two sentences.'),
  proof: z.string().describe('The proof: what comes after ":=", usually a tactic block "by ...".'),
})
export type ProverAnswer = z.infer<typeof ProverAnswerSchema>

export interface EarlierAttempt {
  seq: number
  proof: string
  /** Why it was refused, and Lean's own errors when it compiled that far. */
  reason: string | null
  errors: string | null
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

export function proverPrompt(c: {
  statement: string
  claim: string | null
  earlier: EarlierAttempt[]
  attempt: number
  attempts: number
}): string {
  const earlier = c.earlier
    .slice(-6)
    .map((a) =>
      [
        `### Attempt ${a.seq}`,
        '```lean',
        clip(a.proof, 4000),
        '```',
        a.reason ? `Refused: ${clip(a.reason, 600)}` : '',
        a.errors ? `Lean said:\n${clip(a.errors, 3000)}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n')
  return `You write proofs in Lean ${LEAN_VERSION} with Mathlib ${MATHLIB_VERSION}. Lean's kernel checks every proof. Nothing you say about a proof counts: only a proof the kernel accepts does.

Prove this statement. Everything before the last theorem is part of it and cannot change.

\`\`\`lean
import Mathlib

${c.statement}
\`\`\`
${c.claim ? `\nIn the paper, it stands for: ${clip(c.claim, 600)}\n` : ''}
Rules:
- Write only the proof: what comes after ":=". Usually a tactic block, such as "by\\n  intro n\\n  simp".
- Indent every line after "by" by two spaces.
- Never use sorry, admit, native_decide, axiom, set_option (except maxHeartbeats), run_tac, macros, notation or # commands. A proof that uses them is refused unread.
- Use Mathlib's lemmas by their exact names. If you are not sure of a name, use a tactic that finds it: simp, omega, linarith, nlinarith, positivity, norm_num, ring, decide, aesop, exact?.
- If an earlier attempt failed, read Lean's error and the goal it shows. Fix that, do not start over without a reason.
- If you believe the statement is false, say so in "idea", and still give your best attempt.

This is attempt ${c.attempt} of ${c.attempts}.
${earlier ? `\n## Earlier attempts\n\n${earlier}\n` : ''}
Answer with one JSON object: {"idea": "the idea of the proof", "proof": "by\\n  ..."}`
}

export async function proposeProof(
  model: LanguageModel,
  prompt: string,
  signal: AbortSignal,
): Promise<ProverAnswer> {
  const { output } = await retryOnBadShape(
    () =>
      generateText({
        model,
        prompt,
        output: Output.object({ schema: ProverAnswerSchema }),
        abortSignal: signal,
      }),
    { signal },
  ).catch((e: unknown) => {
    const plain = signal.aborted ? null : describeModelError(e)
    throw plain ? new Error(plain) : e
  })
  if (!output?.proof?.trim()) throw new Error('The prover returned no proof.')
  return output
}
