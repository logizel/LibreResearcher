import { GapSchema } from '@libre/contracts'
import { z } from 'zod'

/** What one gap-finder model proposes. Ids and proposers are added by the job, not the model. */
export const ProposedGapsSchema = z.object({
  gaps: z
    .array(
      z.object({
        kind: GapSchema.shape.kind,
        description: z.string().min(1),
        // Loose on purpose: one id copied slightly wrong must not throw away every gap. The job
        // keeps only ids of passages it showed.
        evidence: z.array(z.string()),
      }),
    )
    .max(8),
})
export type ProposedGaps = z.infer<typeof ProposedGapsSchema>

/** One model's anonymous review of every proposed gap, by label. */
export const GapReviewsSchema = z.object({
  // Loose on purpose: small models write "label": 2 or "score": "4". The job reads the number out
  // of each and keeps scores between 1 and 5.
  reviews: z.array(
    z.object({
      label: z.union([z.string(), z.number()]),
      score: z.union([z.number(), z.string()]),
      reason: z.string().optional(),
    }),
  ),
})

/** One debater's arguments. `attacks` is the number of an earlier argument, as listed. */
export const DebaterSchema = z.object({
  // Loose on purpose: small models write "attacks": "2" or cite a passage id slightly wrong. The job
  // keeps at most 6 arguments, only passages it showed, and only numbers of earlier arguments.
  arguments: z.array(
    z.object({
      claim: z.string(),
      supports: z.array(z.string()).optional(),
      attacks: z.union([z.number(), z.string()]).nullable().optional(),
    }),
  ),
})
export type Debater = z.infer<typeof DebaterSchema>

const evidenceRules = [
  'Use only the evidence table and the passages below. Cite a passage by the id in square',
  'brackets after its cell or before its text, such as E3 or pas_…, exactly as written and without the',
  'brackets. Never invent an id. Never use outside knowledge.',
]

export function gapFinderPrompt(context: string, request: string | undefined): string {
  return [
    'You are the gap finder of a literature review. Find research gaps in the evidence table:',
    '- empty_cell: a combination of method, dataset or metric that no paper tried;',
    '- contradiction: papers that report results which disagree;',
    '- unexplored_future_work: future work that papers name but nobody did.',
    ...evidenceRules,
    'Propose 2 to 5 gaps. Each gap cites the passages that show it.',
    ...(request ? ['', `The researcher asks you to look at this: ${request}`] : []),
    '',
    context,
    '',
    'Answer with one JSON object:',
    '{ "gaps": [{ "kind": "empty_cell", "description": "...", "evidence": ["E1", "E4"] }] }',
  ].join('\n')
}

export function gapReviewPrompt(context: string, labelled: string): string {
  return [
    'You review research gaps that other reviewers proposed. You do not know who proposed which.',
    'Score each gap from 1 (not a real gap, or not worth a paper) to 5 (a clear, well-supported gap',
    'worth a paper). Check that its cited passages really show it.',
    '',
    context,
    '',
    '## Gaps',
    labelled,
    '',
    'Answer with one JSON object, one review per gap label:',
    '{ "reviews": [{ "label": "G1", "score": 4, "reason": "..." }] }',
  ].join('\n')
}

export type DebateRole = 'advocate' | 'skeptic' | 'novelty'

const ROLE_TASK: Record<DebateRole, string[]> = {
  advocate: [
    'You are the advocate. Argue why this gap is real and worth a paper: what is missing, why it',
    'matters, and what a study of it could show. Give 2 to 4 arguments.',
  ],
  skeptic: [
    "You are the skeptic. Attack the advocate's arguments: is the gap real, is it too small, is it",
    'not possible to study, do the passages say less than claimed? Give 2 to 4 arguments. Set',
    '"attacks" to the number of the argument you answer.',
  ],
  novelty: [
    'You are the novelty checker. Below are papers found by searching again for this gap. Say',
    'whether any of them already does this work, naming the paper by its title. If none does, say',
    'so. Give 1 to 3 arguments. Set "attacks" to the number of an argument your finding answers.',
  ],
}

export function debatePrompt(
  role: DebateRole,
  gap: { kind: string; description: string },
  context: string,
  earlier: string,
): string {
  return [
    ...ROLE_TASK[role],
    ...evidenceRules,
    '',
    `## Gap (${gap.kind})`,
    gap.description,
    '',
    context,
    ...(earlier ? ['', '## Arguments so far', earlier] : []),
    '',
    'Answer with one JSON object:',
    '{ "arguments": [{ "claim": "...", "supports": ["pas_..."], "attacks": 1 }] }',
  ].join('\n')
}
