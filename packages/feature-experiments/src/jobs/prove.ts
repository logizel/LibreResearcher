import { createHash } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { JobContext, JobHandler, ModelRef } from '@libre/contracts'
import { describeModelError, UnassignedAgentError } from '@libre/core'
import type { LanguageModel } from 'ai'
import { z } from 'zod'
import checkLean from '../../lean/Check.lean?raw'
import checkScript from '../../lean/check.sh?raw'
import {
  getProof,
  insertAttempt,
  insertProof,
  listAttempts,
  proofIdFor,
  updateProof,
} from '../db/proofs'
import type { ExecResult } from '../docker/exec'
import { dockerFailed, exitReason } from '../docker/sandbox'
import {
  type EarlierStatement,
  formalizePrompt,
  readBackPrompt,
  readInEnglish,
  writeInLean,
} from '../proofs/formalize'
import {
  leanErrors,
  leanFiles,
  parseCheckOutput,
  parseStatement,
  proofProblems,
  type Statement,
  stripSorry,
} from '../proofs/lean'
import { type ProverAnswer, proposeProof, proverPrompt } from '../proofs/prover'
import { LEAN_VERSION, MATHLIB_VERSION } from '../proofs/versions'
import { type StatementPayload, StatementPayloadSchema } from '../protocol'
import { createDockerSandbox, type Sandbox } from '../sandbox'

export const ProveInputSchema = z
  .object({
    /** Lean: definitions, then the theorem to prove, without its proof. Left out, a model writes it. */
    statement: z.string().min(1).max(20_000).optional(),
    /** A proof the researcher wrote. Checked once; no model is asked. */
    proof: z.string().max(50_000).optional(),
    /** The sentence of the paper the theorem stands for. */
    claim: z.string().max(2000).optional(),
    /** How many proofs the prover may write. */
    attempts: z.number().int().min(1).max(32).optional(),
  })
  .refine((v) => v.statement !== undefined || Boolean(v.claim?.trim()), {
    message: 'Give a statement in Lean, or a sentence to write as one.',
  })
  .refine((v) => v.statement !== undefined || v.proof === undefined, {
    message: 'A proof needs the statement it proves.',
  })
export type ProveInput = z.infer<typeof ProveInputSchema>

const DEFAULT_ATTEMPTS = 8
/** Loading Mathlib takes 2 to 4 GB. The rest is room for a heavy proof. */
const LIMITS = { memoryGb: 8, cpus: 2, minutesPerStep: 15 }

export interface ProveDeps {
  sandbox?: () => Sandbox
  /** The prover's model call. Tests replace it to see exactly what the prover is told. */
  propose?: (model: LanguageModel, prompt: string, signal: AbortSignal) => Promise<ProverAnswer>
  /** Writes a sentence as a Lean statement. */
  formalize?: (model: LanguageModel, prompt: string, signal: AbortSignal) => Promise<string>
  /** Says in English what a Lean statement means. */
  readBack?: (model: LanguageModel, prompt: string, signal: AbortSignal) => Promise<string>
}

interface Drafted {
  statement: string
  /** The model that wrote it. */
  writtenBy: string
  /** What a model that never saw the sentence says the Lean text means. */
  readBack: string | null
}

interface Checkpoint {
  drafted?: Drafted
  /** Why no statement could be written. A retry says it again and asks no model. */
  draftError?: string
  statementCompiled?: boolean
}

/** How often a model may try to write a sentence in Lean before the job gives up. */
const DRAFT_TRIES = 3

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const NOTE =
  'Lean will check the proof of exactly this statement. Read it as carefully as the paper: a proof of the wrong statement is still a proof, of the wrong thing. Approving locks it.'

/**
 * Proves a theorem in Lean. The researcher approves the statement first; then each proof, the
 * researcher's own or the prover's, is compiled and checked by Lean's kernel in the sandbox. A proof
 * counts only when the trusted check (lean/Check.lean) accepts it. Not finding one is a result too.
 */
export function createProveJob(deps: ProveDeps = {}): JobHandler<ProveInput> {
  return {
    type: 'experiments.prove',
    input: ProveInputSchema,
    limits: { maxMs: 4 * 60 * 60_000 },

    async run(ctx, input) {
      const sandbox = (deps.sandbox ?? createDockerSandbox)()
      const propose = deps.propose ?? proposeProof
      const formalize = deps.formalize ?? writeInLean
      const readBack = deps.readBack ?? readInEnglish

      const proofId = proofIdFor(ctx.jobId)
      const claim = input.claim?.trim() || null

      // Without a statement, a model writes one from the sentence, and Lean must be able to read it
      // before the researcher does.
      const before = ctx.getCheckpoint<Checkpoint>()
      if (before?.draftError) throw new Error(before.draftError)
      let drafted = before?.drafted
      if (!input.statement && claim && !drafted) {
        drafted = await draftStatement(claim)
        ctx.checkpoint({ drafted } satisfies Checkpoint)
        ctx.audit({
          actor: 'agent',
          action: 'proof.statement.proposed',
          model: proverModels(ctx)[0]?.ref ?? null,
          promptHash: null,
          detail: { statement: drafted.statement },
        })
      }
      const given = (input.statement ?? drafted?.statement ?? '').trim()

      // Refuse what could never be checked honestly before anyone reads it.
      const payload: StatementPayload = {
        statement: given,
        theorem: parseStatement(given).theorem,
        claim,
        note: NOTE,
        ...(drafted ? { writtenBy: drafted.writtenBy, readBack: drafted.readBack } : {}),
      }
      const outcome = ctx.approval<unknown>('statement', 'theorem', payload)
      if (outcome.status === 'rejected') {
        ctx.audit({
          actor: 'researcher',
          action: 'proof.statement.rejected',
          model: null,
          promptHash: null,
          detail: { reason: outcome.reason ?? null },
        })
        return { ok: false }
      }
      let statementText = payload.statement
      if (outcome.status === 'edited') {
        const edited = StatementPayloadSchema.pick({ statement: true }).safeParse(outcome.value)
        if (!edited.success) throw new Error('The edited statement is missing its Lean text.')
        statementText = edited.data.statement.trim()
      }
      const statement = parseStatement(statementText)

      const now = Date.now()
      insertProof(ctx.db, {
        id: proofId,
        jobId: ctx.jobId,
        statement: statementText,
        theorem: statement.theorem,
        statementHash: sha256(statementText),
        claim: payload.claim,
        status: 'checking',
        proof: null,
        axioms: [],
        reason: null,
        leanVersion: LEAN_VERSION,
        mathlibVersion: MATHLIB_VERSION,
        attempts: 0,
        createdAt: now,
        checkedAt: now,
      })
      ctx.dataChanged('proofs')
      const row = getProof(ctx.db, proofId)
      // A retry after a statement that did not compile must fail the same way, not quietly succeed.
      if (row?.status === 'invalid')
        throw new Error(row.reason ?? 'The statement does not compile.')
      if (row && row.status !== 'checking') return { ok: row.status === 'verified', proofId }

      const { dirs, run } = await ready()
      const statementSrc = path.join(dirs.root, 'statement')
      await writeStatement(statementSrc, statement)

      // 1. The statement alone, once. Every attempt is checked against this compiled form.
      if (!ctx.getCheckpoint<Checkpoint>()?.statementCompiled) {
        ctx.progress('Compiling the statement')
        await fsp.rm(dirs.stmt, { recursive: true, force: true })
        await fsp.mkdir(dirs.stmt, { recursive: true })
        const result = await run(
          'statement',
          [
            { kind: 'bind', source: statementSrc, target: '/src', readonly: true },
            { kind: 'bind', source: dirs.stmt, target: '/stmt', readonly: false },
          ],
          proofId.slice(-12),
        )
        ctx.signal.throwIfAborted()
        if (result.code !== 0) {
          // Out of time or memory says nothing about the statement.
          const failure = stepFailure(result)
          if (failure) throw new Error(`Lean could not read the statement. ${failure}`)
          const reason = `The statement does not compile in Lean: ${leanErrors(output(result)) || 'no message'}`
          updateProof(ctx.db, proofId, { status: 'invalid', reason, checkedAt: Date.now() })
          ctx.dataChanged('proofs')
          ctx.audit({
            actor: 'system',
            action: 'proof.statement.invalid',
            model: null,
            promptHash: null,
            detail: { proofId, reason },
          })
          throw new Error(reason)
        }
        ctx.checkpoint({ drafted, statementCompiled: true } satisfies Checkpoint)
      }

      // 2. Proofs, one at a time, until the kernel accepts one.
      const models = input.proof ? [] : proverModels(ctx)
      if (!input.proof && models.length === 0) {
        throw new Error(
          'No model is assigned to the prover. Choose one in Settings, or give a proof.',
        )
      }
      const total = input.proof ? 1 : (input.attempts ?? DEFAULT_ATTEMPTS)

      for (let seq = 1; seq <= total; seq++) {
        ctx.signal.throwIfAborted()
        const earlier = listAttempts(ctx.db, proofId)
        const done = earlier.find((a) => a.seq === seq)
        if (done?.verified) break
        if (done) continue

        let proof: string
        let ref: ModelRef | null = null
        if (input.proof) {
          proof = input.proof
        } else {
          const agent = models[(seq - 1) % models.length]
          if (!agent) throw new Error('No model is assigned to the prover.')
          ref = agent.ref
          ctx.progress(`Writing proof ${seq} of ${total}`, { done: seq - 1, total })
          const prompt = proverPrompt({
            statement: statementText,
            claim: payload.claim,
            earlier: earlier.map((a) => ({
              seq: a.seq,
              proof: a.proof,
              reason: a.reason,
              errors: a.errors,
            })),
            attempt: seq,
            attempts: total,
          })
          try {
            proof = (await propose(agent.model, prompt, ctx.signal)).proof
          } catch (e) {
            ctx.signal.throwIfAborted()
            if (seq === 1) throw e
            // The attempts so far are stored. A model that cannot answer now ends the search.
            const why = describeModelError(e) ?? (e instanceof Error ? e.message : String(e))
            return finishUnproven(ctx, proofId, seq - 1, `The prover stopped answering: ${why}`)
          }
          ctx.step()
        }

        const started = Date.now()
        const verdict = await checkOne(proof, seq)
        insertAttempt(ctx.db, {
          id: `${proofId}:${seq}`,
          proofId,
          seq,
          proof,
          verified: verdict.verified,
          reason: verdict.reason,
          errors: verdict.errors,
          axioms: verdict.axioms,
          proposedBy: ref,
          durationMs: Date.now() - started,
          createdAt: Date.now(),
        })
        ctx.audit({
          actor: ref ? 'agent' : 'researcher',
          action: 'proof.attempt',
          model: ref,
          promptHash: null,
          detail: { proofId, seq, verified: verdict.verified, reason: verdict.reason },
        })
        updateProof(ctx.db, proofId, { attempts: seq, checkedAt: Date.now() })
        ctx.dataChanged('proofs')

        if (verdict.verified) {
          updateProof(ctx.db, proofId, {
            status: 'verified',
            proof,
            axioms: verdict.axioms,
            reason: null,
            attempts: seq,
            checkedAt: Date.now(),
          })
          ctx.audit({
            actor: 'system',
            action: 'proof.verified',
            model: ref,
            promptHash: null,
            detail: { proofId, theorem: statement.theorem, axioms: verdict.axioms, attempts: seq },
          })
          ctx.dataChanged('proofs')
          return { ok: true, proofId }
        }
      }

      const final = getProof(ctx.db, proofId)
      if (final?.status === 'verified') return { ok: true, proofId }
      const n = listAttempts(ctx.db, proofId).length
      return finishUnproven(
        ctx,
        proofId,
        n,
        `No attempt was accepted by Lean's kernel in ${n} ${n === 1 ? 'try' : 'tries'}.`,
      )

      /** Docker and the Lean image, ready to use, and the folders of this proof. */
      async function ready() {
        const status = await sandbox.status(ctx.signal)
        if (status.state !== 'ready') {
          throw new Error(`Docker is not ready (${status.state}). Open Experiments to set it up.`)
        }
        ctx.progress('Getting Lean and Mathlib ready')
        await sandbox.ensureLeanImage(ctx.signal, (m) => ctx.progress(m))
        const dirs = await prepareDirs(ctx.projectDir, proofId)
        const run = async (
          step: 'statement' | 'proof' | 'check',
          mounts: Mount[],
          name: string,
          env = {},
        ) => {
          const result = await sandbox.runLean({
            jobId: ctx.jobId,
            name: `lr-lean-${step}-${name}`,
            step,
            mounts: [
              ...mounts,
              { kind: 'bind', source: dirs.check, target: '/check', readonly: true },
            ],
            env,
            memoryGb: LIMITS.memoryGb,
            cpus: LIMITS.cpus,
            timeoutMs: LIMITS.minutesPerStep * 60_000,
            logFile: dirs.log,
            signal: ctx.signal,
          })
          ctx.signal.throwIfAborted()
          // Docker itself failed: nobody's proof is at fault, so the job tries again later.
          const docker = dockerFailed(result)
          if (docker) throw new Error(`The sandbox could not start: ${docker}`)
          return result
        }
        return { dirs, run }
      }

      /** Has a model write the sentence in Lean until it compiles, then has it read back. */
      async function draftStatement(sentence: string): Promise<Drafted> {
        const models = proverModels(ctx)
        const [writer] = models
        if (!writer) throw new Error('No model is assigned to the prover. Choose one in Settings.')
        const { dirs, run } = await ready()
        const earlier: EarlierStatement[] = []
        for (let n = 1; n <= DRAFT_TRIES; n++) {
          ctx.signal.throwIfAborted()
          ctx.progress(`Writing the sentence in Lean, try ${n} of ${DRAFT_TRIES}`)
          const written = stripSorry(
            await formalize(writer.model, formalizePrompt(sentence, earlier), ctx.signal),
          )
          ctx.step()
          const error = await compileDraft(written, n)
          if (error) {
            earlier.push({ statement: written, error })
            continue
          }
          return {
            statement: written,
            writtenBy: writer.ref.modelId,
            readBack: await readItBack(written),
          }
        }
        const draftError = `The prover could not write the sentence in Lean. Its last try did not compile: ${earlier.at(-1)?.error}`
        ctx.checkpoint({ draftError } satisfies Checkpoint)
        throw new Error(draftError)

        async function compileDraft(written: string, n: number): Promise<string | null> {
          let parsed: Statement
          try {
            parsed = parseStatement(written)
          } catch (e) {
            return e instanceof Error ? e.message : String(e)
          }
          const draft = path.join(dirs.root, 'draft', String(n))
          const src = path.join(draft, 'src')
          const out = path.join(draft, 'out')
          await fsp.rm(draft, { recursive: true, force: true })
          await fsp.mkdir(out, { recursive: true })
          await writeStatement(src, parsed)
          const result = await run(
            'statement',
            [
              { kind: 'bind', source: src, target: '/src', readonly: true },
              { kind: 'bind', source: out, target: '/stmt', readonly: false },
            ],
            `${proofId.slice(-12)}-draft-${n}`,
          )
          ctx.signal.throwIfAborted()
          const failure = stepFailure(result)
          if (failure) throw new Error(failure)
          return result.code === 0 ? null : leanErrors(output(result)) || 'no message'
        }

        /** By another model than the writer when there is one. It never sees the sentence. */
        async function readItBack(written: string): Promise<string | null> {
          const reader = models[1] ?? writer
          if (!reader) return null
          ctx.progress('Reading the Lean statement back in English')
          ctx.step()
          try {
            const text = await readBack(reader.model, readBackPrompt(written), ctx.signal)
            return text.trim() || null
          } catch {
            // Only a help for the researcher, who decides either way.
            ctx.signal.throwIfAborted()
            return null
          }
        }
      }

      /** One proof: refused words, then the compile, then the trusted check, each its own container. */
      async function checkOne(
        proof: string,
        seq: number,
      ): Promise<{
        verified: boolean
        reason: string | null
        errors: string | null
        axioms: string[]
      }> {
        const problems = proofProblems(proof)
        if (problems.length > 0) {
          return { verified: false, reason: problems.join(' '), errors: null, axioms: [] }
        }
        const attempt = path.join(dirs.root, 'attempts', String(seq))
        const src = path.join(attempt, 'src')
        const out = path.join(attempt, 'out')
        await fsp.rm(attempt, { recursive: true, force: true })
        await Promise.all([src, out].map((d) => fsp.mkdir(d, { recursive: true })))
        await fsp.writeFile(
          path.join(src, 'LrProof.lean'),
          leanFiles(statement, proof)['LrProof.lean'],
        )

        ctx.progress(`Compiling proof ${seq}`)
        const compiled = await run(
          'proof',
          [
            { kind: 'bind', source: src, target: '/src', readonly: true },
            { kind: 'bind', source: out, target: '/proof', readonly: false },
          ],
          `${proofId.slice(-12)}-${seq}`,
        )
        ctx.signal.throwIfAborted()
        if (compiled.code !== 0) {
          const errors = stepFailure(compiled) ?? leanErrors(output(compiled))
          await fsp.rm(out, { recursive: true, force: true })
          return { verified: false, reason: 'The proof did not compile.', errors, axioms: [] }
        }

        ctx.progress(`Checking proof ${seq} with Lean's kernel`)
        const checked = await run(
          'check',
          [
            { kind: 'bind', source: dirs.stmt, target: '/stmt', readonly: true },
            { kind: 'bind', source: out, target: '/proof', readonly: true },
          ],
          `${proofId.slice(-12)}-${seq}`,
          { LR_THEOREM: statement.theorem },
        )
        ctx.signal.throwIfAborted()
        const failure = stepFailure(checked)
        if (failure) return { verified: false, reason: failure, errors: null, axioms: [] }
        // Killed by a signal (code null) is not a pass.
        const result = parseCheckOutput(checked.stdout, checked.code ?? -1)
        if (!result.verified) await fsp.rm(out, { recursive: true, force: true })
        return {
          verified: result.verified,
          reason: result.reason,
          errors: null,
          axioms: result.axioms,
        }
      }
    },
  }
}

/** The prover's models. Settings saved before the prover existed name none: use the experiment agent's. */
function proverModels(ctx: JobContext) {
  try {
    return ctx.models.forAgent('prover')
  } catch (e) {
    if (e instanceof UnassignedAgentError) return ctx.models.forAgent('experiment')
    throw e
  }
}

type Mount = Parameters<Sandbox['runLean']>[0]['mounts'][number]

const output = (r: ExecResult) => `${r.stdout}\n${r.stderr}`

/** Why a step was stopped at one of its limits, or null when it ran to its end. */
function stepFailure(result: ExecResult): string | null {
  if (result.timedOut || result.code === 137) {
    return exitReason(result, LIMITS.memoryGb, LIMITS.minutesPerStep)
  }
  return null
}

function finishUnproven(ctx: JobContext, proofId: string, attempts: number, reason: string) {
  updateProof(ctx.db, proofId, { status: 'unproven', reason, attempts, checkedAt: Date.now() })
  ctx.audit({
    actor: 'system',
    action: 'proof.unproven',
    model: null,
    promptHash: null,
    detail: { proofId, attempts, reason },
  })
  ctx.dataChanged('proofs')
  return { ok: false, proofId }
}

/**
 * The proof's folder in the project:
 *   proofs/<id>/draft/<n>/                   statements a model wrote from a sentence, if it did
 *   proofs/<id>/statement/LrStatement.lean   the approved statement, with sorry
 *   proofs/<id>/stmt/                        its compiled form, read-only to every later step
 *   proofs/<id>/check/                       the trusted check, written by the app every run
 *   proofs/<id>/attempts/<n>/                each proof, and its compiled form if it compiled
 */
async function prepareDirs(projectDir: string, proofId: string) {
  const root = path.join(projectDir, 'proofs', proofId)
  const check = path.join(root, 'check')
  await fsp.mkdir(check, { recursive: true })
  // Written fresh every run, so nothing left in the folder can stand in for the real check.
  await fsp.writeFile(path.join(check, 'Check.lean'), checkLean)
  await fsp.writeFile(path.join(check, 'check.sh'), checkScript)
  return {
    root,
    stmt: path.join(root, 'stmt'),
    check,
    log: path.join(root, 'log.txt'),
  }
}

async function writeStatement(dir: string, statement: Statement) {
  await fsp.mkdir(dir, { recursive: true })
  await fsp.writeFile(
    path.join(dir, 'LrStatement.lean'),
    leanFiles(statement, 'sorry')['LrStatement.lean'],
  )
}
