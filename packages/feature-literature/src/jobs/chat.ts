import { createHash } from 'node:crypto'
import { type JobHandler, type Passage, type PassageId, PassageIdSchema } from '@libre/contracts'
import { assembleContext } from '@libre/core'
import { Output, streamText } from 'ai'
import { asc, desc } from 'drizzle-orm'
import { z } from 'zod'
import { lit_ChatMessages } from '../db/schema'

export const ChatInputSchema = z.object({ question: z.string().trim().min(1).max(4000) })
export type ChatInput = z.infer<typeof ChatInputSchema>

/**
 * What the model answers. Ids are read loosely: a model that copies a long id slightly wrong must
 * not lose the whole answer. `resolveCited` keeps only ids of passages it was shown.
 */
export const ChatAnswerSchema = z.object({
  answer: z.string(),
  passageIds: z.array(z.string()),
})

/**
 * The shown passages the model cites. An id counts when it is exactly a shown id, or, without its
 * brackets and spaces, the start (at least 8 characters of the uuid) of exactly one shown id.
 * Anything else is dropped, never guessed.
 */
export function resolveCited(
  ids: string[],
  shown: Iterable<PassageId>,
  labels: Map<string, PassageId> = new Map(),
): PassageId[] {
  const known = [...shown]
  const out = new Set<PassageId>()
  for (const raw of ids) {
    const id = raw
      .trim()
      .replace(/^\[|\]$/g, '')
      .trim()
    const byLabel = labels.get(id.toUpperCase())
    if (byLabel) {
      out.add(byLabel)
      continue
    }
    const exact = known.find((k) => k === id)
    if (exact) {
      out.add(exact)
      continue
    }
    const body = id.replace(/^pas_/, '')
    if (body.length < 8) continue
    const matches = known.filter((k) => k.slice(4).startsWith(body))
    if (matches.length === 1 && matches[0] && PassageIdSchema.safeParse(matches[0]).success) {
      out.add(matches[0])
    }
  }
  return [...out]
}

/** The screen gets the growing answer at most this often, so a fast model does not flood it. */
export const DRAFT_EVERY_MS = 120

/** The recent conversation, oldest first, so a follow-up question has its context. */
function history(db: Parameters<JobHandler<ChatInput>['run']>[0]['db'], before: string) {
  return db
    .select()
    .from(lit_ChatMessages)
    .orderBy(desc(lit_ChatMessages.createdAt), desc(lit_ChatMessages.id))
    .limit(8)
    .all()
    .filter((m) => m.id !== before)
    .reverse()
    .map((m) => `${m.role === 'researcher' ? 'Researcher' : 'Assistant'}: ${m.text}`)
}

export function chatPrompt(context: string): string {
  return [
    "You answer the researcher's question using only the passages below, from papers in their",
    'project. Each passage starts with its label, such as [P3]. Cite every statement with the label',
    'of the passage it comes from, in brackets, right after the statement: "... in Swahili [P3]."',
    'If the passages do not answer the question, say so plainly. Never use outside knowledge, and',
    'never cite a label that is not listed.',
    '',
    context,
    '',
    'Answer with one JSON object: { "answer": "...", "passageIds": ["P3", "P7"] }',
  ].join('\n')
}

/**
 * Passages get short labels (P1, P2 …) in the prompt: models copy "P3" reliably, and a long uuid
 * often slightly wrong. `labels` maps a label back to the passage id.
 */
export function labelPassages(passages: Passage[]): {
  labelled: Passage[]
  labels: Map<string, PassageId>
} {
  const labels = new Map<string, PassageId>()
  const labelled = passages.map((p, i) => {
    labels.set(`P${i + 1}`, p.id)
    return { ...p, id: `P${i + 1}` as PassageId }
  })
  return { labelled, labels }
}

/** The answer with each label citation ("[P3]", "[P3, P7]") written as the passage id. */
export function unlabel(text: string, labels: Map<string, PassageId>): string {
  return text.replace(/\[(\s*P\d+\s*(?:[,;]\s*P\d+\s*)*)\]/gi, (whole, inner: string) => {
    const ids = inner.split(/[,;]/).map((l) => labels.get(l.trim().toUpperCase()))
    return ids.every(Boolean) ? `[${ids.join(', ')}]` : whole
  })
}

type ChatContext = Parameters<JobHandler<ChatInput>['run']>[0]

/**
 * Streams the model's answer and sends the text written so far to the screen as progress
 * (`{ draft }`), so the researcher reads it while the model writes. Returns the whole answer,
 * checked against `ChatAnswerSchema`.
 */
async function streamAnswer(
  ctx: ChatContext,
  model: Parameters<typeof streamText>[0]['model'],
  prompt: string,
  labels: Map<string, PassageId>,
): Promise<z.infer<typeof ChatAnswerSchema>> {
  // streamText does not throw; it reports errors here. Keep the first one and throw it below,
  // so the job fails with the provider's own message (already cleaned of keys by the registry).
  let failed: unknown
  const result = streamText({
    model,
    prompt,
    output: Output.object({ schema: ChatAnswerSchema }),
    abortSignal: ctx.signal,
    onError: ({ error }) => {
      failed ??= error
    },
  })
  let sent = ''
  let sentAt = 0
  try {
    for await (const partial of result.partialOutputStream) {
      const draft = partial?.answer
      if (typeof draft !== 'string' || draft === sent) continue
      const now = Date.now()
      if (now - sentAt < DRAFT_EVERY_MS) continue
      ctx.progress('Writing the answer', { draft: unlabel(draft, labels) })
      sent = draft
      sentAt = now
    }
  } catch (e) {
    failed ??= e
  }
  if (failed !== undefined) throw failed
  return result.output
}

/**
 * One turn of "Ask the library": search the project's passages for the question, then let the
 * research model answer from them. It cites only passages it was shown, like every agent.
 */
export const chatJob: JobHandler<ChatInput> = {
  type: 'literature.chat',
  input: ChatInputSchema,
  limits: { maxSteps: 10, maxMs: 5 * 60_000 },

  async run(ctx, input) {
    const questionId = `${ctx.jobId}:q`
    const now = Date.now()
    ctx.db
      .insert(lit_ChatMessages)
      .values({
        id: questionId,
        role: 'researcher',
        text: input.question,
        passageIds: [],
        jobId: ctx.jobId,
        createdAt: now,
      })
      .onConflictDoNothing()
      .run()
    ctx.dataChanged('chat')

    ctx.progress('Searching the library')
    const hits = await ctx.ports.passages.searchPassages({ text: input.question, limit: 12 })
    const passages: Passage[] = hits.map((hit) => hit.passage)
    const shown = new Set<PassageId>(passages.map((p) => p.id))
    const paperCount = new Set(passages.map((p) => p.paperId)).size
    ctx.progress(
      passages.length > 0
        ? `Found ${passages.length} passages in ${paperCount} ${paperCount === 1 ? 'paper' : 'papers'}`
        : 'No passage matches the question',
    )

    let answer = 'No passage in this project answers that yet.'
    let cited: PassageId[] = []
    if (passages.length > 0) {
      const [model] = ctx.models.forAgent('research')
      if (!model) throw new Error('No research model is assigned')
      const brief = (await ctx.ports.papers.getBrief?.()) ?? undefined
      const { labelled, labels } = labelPassages(passages)
      const context = assembleContext({
        brief,
        inputs: [...history(ctx.db, questionId), `Researcher: ${input.question}`].join('\n'),
        passages: labelled,
      })
      const prompt = chatPrompt(context)
      ctx.progress('Writing the answer')
      const output = await streamAnswer(ctx, model.model, prompt, labels)
      ctx.step()
      answer = unlabel(output.answer, labels)
      cited = resolveCited(output.passageIds, shown, labels)
      ctx.audit({
        actor: 'agent',
        action: 'chat.answered',
        model: model.ref,
        promptHash: createHash('sha256').update(prompt).digest('hex'),
        detail: { passages: passages.length, cited: cited.length },
      })
    }

    ctx.db
      .insert(lit_ChatMessages)
      .values({
        id: `${ctx.jobId}:a`,
        role: 'assistant',
        text: answer,
        passageIds: cited,
        jobId: ctx.jobId,
        createdAt: Math.max(Date.now(), now + 1),
      })
      .onConflictDoNothing()
      .run()
    ctx.dataChanged('chat')
    return { passageIds: cited }
  },
}

/** The conversation, oldest first, for the chat screen. */
export function listChat(db: Parameters<JobHandler<ChatInput>['run']>[0]['db']) {
  return db
    .select()
    .from(lit_ChatMessages)
    .orderBy(asc(lit_ChatMessages.createdAt), asc(lit_ChatMessages.id))
    .all()
}
