import { createHash } from 'node:crypto'
import type { Gap } from '@libre/contracts'
import { describeModelError, retryOnBadShape } from '@libre/core'
import { generateText, type LanguageModel, Output } from 'ai'
import { z } from 'zod'
import { RequirementSchema } from './protocol'

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** How a setup's scripts talk to the sandbox. The same text goes to the agent and the docs. */
export const PROTOCOL = `The experiment runs in a Linux container without network, in three scripts:
- prepare.py (optional) runs once, before anything is locked. LR_DATA is a writable folder. It writes the data the method may see into $LR_DATA/public and held-out data (such as test labels) into $LR_DATA/private.
- method.py runs for every run. Here LR_DATA is the public folder itself, read-only: prepare.py's $LR_DATA/public/train.json is $LR_DATA/train.json in method.py. It writes its outputs (such as predictions) into the writable folder LR_OUTPUT. It never sees private data or eval.py.
- eval.py runs after method.py, in a separate container. LR_DATA is the whole data folder (public and private), LR_PREDICTIONS is method.py's output folder, read-only. It writes a JSON object of numbers to the file LR_METRICS, such as {"accuracy": 0.91}.
Only the paths in these variables are writable, plus /tmp. The scripts use only the Python standard library and the pinned packages listed in requirements.`

const MAX_TEXT = 4000
const clip = (text: string, max = MAX_TEXT) =>
  text.length > max ? `${text.slice(0, max)}\n[…cut]` : text

/** What the agent answers. Loose where small models slip: "Maximize", a missing empty list. */
export const DraftSchema = z.object({
  metric: z.string().describe('The key in the metrics JSON that decides which run is better.'),
  goal: z.string().describe('maximize or minimize'),
  requirements: z.array(z.string()).optional().describe('Pinned packages, name==version.'),
  prepare: z
    .string()
    .nullable()
    .optional()
    .describe('prepare.py, or null when no data must be made.'),
  method: z.string().describe('method.py: a simple, honest baseline.'),
  eval: z.string().describe('eval.py: computes the metric from the predictions and private data.'),
  notes: z.string().optional().describe('What the researcher should check before approving.'),
})
export interface Draft {
  metric: string
  goal: 'maximize' | 'minimize'
  requirements: z.infer<typeof RequirementSchema>[]
  prepare: string | null
  method: string
  eval: string
  notes: string
}

/** The strict setup, or an error that says what is wrong with the agent's answer. */
export function readDraft(answer: z.infer<typeof DraftSchema>): Draft {
  const goal = answer.goal.trim().toLowerCase()
  if (!goal.startsWith('max') && !goal.startsWith('min')) {
    throw new Error(
      `The experiment agent's goal "${goal.slice(0, 30)}" is not maximize or minimize`,
    )
  }
  const requirements = (answer.requirements ?? []).map((r) => r.trim()).filter(Boolean)
  for (const r of requirements) {
    if (!RequirementSchema.safeParse(r).success) {
      throw new Error(
        `The experiment agent's package "${r.slice(0, 60)}" is not pinned as name==version`,
      )
    }
  }
  const metric = answer.metric.trim()
  if (!metric || !answer.method.trim() || !answer.eval.trim()) {
    throw new Error('The experiment agent left out the metric, method.py or eval.py')
  }
  return {
    metric,
    goal: goal.startsWith('max') ? 'maximize' : 'minimize',
    requirements,
    prepare: answer.prepare?.trim() ? answer.prepare : null,
    method: answer.method,
    eval: answer.eval,
    notes: answer.notes?.trim() ?? '',
  }
}

export function draftPrompt(gap: Gap, request: string | undefined): string {
  return `You set up a small, reproducible experiment for a research gap. A researcher reviews it before anything runs.

Gap (${gap.kind}): ${clip(gap.description)}
${request ? `What to look at: ${clip(request)}\n` : ''}
${PROTOCOL}

Rules:
- Use a small public dataset that prepare.py can download with the standard library or a pinned package, and split it reproducibly (fixed seed). Never make up data.
- The baseline method must be simple and must not read private data.
- eval.py must be the fair, standard measure for this gap. Later only method.py changes, so eval.py decides what "better" means.
- Pin every package with an exact version that has wheels for Linux and Python 3.12.
- The experiment must finish in minutes on 2 CPUs and 4 GB of memory, without a GPU.

Answer with one JSON object with these fields, the scripts as strings:
{"metric": "accuracy", "goal": "maximize", "requirements": ["scikit-learn==1.6.1"], "prepare": "...", "method": "...", "eval": "...", "notes": "..."}
"goal" is "maximize" or "minimize". "prepare" is null when no data must be made.`
}

export async function draftSetup(
  model: LanguageModel,
  prompt: string,
  signal: AbortSignal,
): Promise<Draft> {
  const { output } = await retryOnBadShape(
    () =>
      generateText({
        model,
        prompt,
        output: Output.object({ schema: DraftSchema }),
        abortSignal: signal,
      }),
    { signal },
  ).catch((e: unknown) => {
    // Say what went wrong in plain words, not the provider's raw message.
    const plain = signal.aborted ? null : describeModelError(e)
    throw plain ? new Error(plain) : e
  })
  if (!output) throw new Error('The experiment agent returned no setup.')
  return readDraft(output)
}

export const ProposalSchema = z.object({
  rationale: z.string().describe('What you change and why you expect it to do better.'),
  method: z.string().describe('The complete new method.py.'),
})
export type Proposal = z.infer<typeof ProposalSchema>

export interface HistoryItem {
  seq: number
  rationale: string
  score: number | null
  kept: boolean
  error: string | null
}

export interface ProposalContext {
  gap: Gap
  request?: string
  metric: string
  goal: 'maximize' | 'minimize'
  evalScript: string
  dataFiles: string[]
  bestMethod: string
  bestScore: number
  history: HistoryItem[]
  attempt: number
  attempts: number
}

export function proposalPrompt(c: ProposalContext): string {
  const history = c.history
    .slice(-15)
    .map(
      (h) =>
        `- Run ${h.seq}: ${clip(h.rationale, 300)} → ${
          h.error ? `failed: ${clip(h.error, 300)}` : `${c.metric} = ${h.score}`
        }${h.kept ? ' (kept)' : ''}`,
    )
    .join('\n')
  return `You improve the method of an experiment. Only method.py may change; the data and eval.py are locked.

Gap (${c.gap.kind}): ${clip(c.gap.description)}
${c.request ? `What to look at: ${clip(c.request)}\n` : ''}
Goal: ${c.goal} ${c.metric}. Best so far: ${c.bestScore}. This is change ${c.attempt} of ${c.attempts}.

${PROTOCOL}

Files in public data (first 50): ${c.dataFiles.slice(0, 50).join(', ') || 'none'}

eval.py (locked):
\`\`\`python
${clip(c.evalScript, 8000)}
\`\`\`

Best method.py so far:
\`\`\`python
${clip(c.bestMethod, 30_000)}
\`\`\`

Runs so far:
${history || '- none'}

Propose one focused change that is likely to improve ${c.metric}. Do not repeat a change that failed or did not help. Return the complete new method.py.

Answer with one JSON object: {"rationale": "what you change and why", "method": "the complete new method.py"}`
}

export async function proposeMethod(
  model: LanguageModel,
  prompt: string,
  signal: AbortSignal,
): Promise<Proposal> {
  const { output } = await retryOnBadShape(
    () =>
      generateText({
        model,
        prompt,
        output: Output.object({ schema: ProposalSchema }),
        abortSignal: signal,
      }),
    { signal },
  ).catch((e: unknown) => {
    // Say what went wrong in plain words, not the provider's raw message.
    const plain = signal.aborted ? null : describeModelError(e)
    throw plain ? new Error(plain) : e
  })
  if (!output) throw new Error('The experiment agent returned no change.')
  return output
}
