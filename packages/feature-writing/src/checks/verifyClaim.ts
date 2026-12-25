import type { CheckResult, Claim, ClaimId, ModelRegistry, Ports } from '@libre/contracts'
import { plainText } from '@libre/core'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { shortCite } from '../cite'
import { wr_CheckResults, wr_Claims } from '../db/schema'
import { type ClaimCheckerRunResult, runClaimChecker } from './claimChecker'
import { proofAsPassage, runsAsPassages } from './sources'
import {
  type DeterministicVerificationResult,
  loadClaim,
  type PersistCheckEntry,
  persistClaimChecks,
  verifyClaimDeterministic,
} from './verifyDeterministic'

/** Runs the two models, or hands back what they said about the same sentence and sources. */
type AskModels = (ask: () => Promise<ClaimCheckerRunResult>) => Promise<ClaimCheckerRunResult>

export interface VerifyClaimOptions {
  models: ModelRegistry
  signal?: AbortSignal
  step?: () => void
  perModelTimeoutMs?: number
  now?: () => number
}

export interface ClaimEvaluationResult {
  claim: Claim
  deterministic: DeterministicVerificationResult
  ai: ClaimCheckerRunResult | null
  results: [CheckResult, CheckResult, CheckResult]
  entries: PersistCheckEntry[]
  status: 'supported' | 'failed' | 'unsure'
  needsSettings: boolean
}

export interface FullClaimVerificationResult extends ClaimEvaluationResult {
  checkedAt: number
}

/**
 * Evaluates a claim through deterministic checks and (when citations resolve and accessible
 * passages exist) the two-family AI claim checker, without touching the database.
 */
export async function evaluateClaim(
  ports: Ports,
  claim: Claim,
  opts: Omit<VerifyClaimOptions, 'now'>,
  once: AskModels = (ask) => ask(),
): Promise<ClaimEvaluationResult> {
  const deterministic = await verifyClaimDeterministic(ports, claim)
  const [citationResult, quoteResult, numbersResult] = deterministic.results

  if (!citationResult.ok) {
    const entries: PersistCheckEntry[] = deterministic.results.map((result) => ({
      result,
      verdicts: null,
    }))
    return {
      claim: { ...claim, status: 'failed' },
      deterministic,
      ai: null,
      results: deterministic.results,
      entries,
      status: 'failed',
      needsSettings: false,
    }
  }

  const deterministicContentOk = quoteResult.ok && numbersResult.ok

  // What the two models read: the cited passages, and the cited runs and theorems as text.
  const sources = [
    ...deterministic.evidence.passages,
    ...runsAsPassages(deterministic.evidence.runs),
    ...deterministic.evidence.proofs.map(proofAsPassage),
  ]
  if (sources.length === 0) {
    const noPassagesResult: CheckResult = {
      claimId: claim.id,
      check: 'claim',
      ok: false,
      detail: 'No accessible literature passages cited for AI claim verification.',
    }
    const status: 'failed' | 'unsure' = deterministicContentOk ? 'unsure' : 'failed'
    const results: [CheckResult, CheckResult, CheckResult] = [
      noPassagesResult,
      quoteResult,
      numbersResult,
    ]
    const entries: PersistCheckEntry[] = results.map((result) => ({ result, verdicts: null }))
    return {
      claim: { ...claim, status },
      deterministic,
      ai: null,
      results,
      entries,
      status,
      needsSettings: false,
    }
  }

  const papers = new Map<string, string>()
  for (const { paperId } of deterministic.evidence.passages) {
    const paper = papers.has(paperId) ? null : await ports.papers.getPaper(paperId)
    if (paper) papers.set(paperId, `${shortCite(paper)}: ${paper.title}`)
  }

  const said = await once(() =>
    runClaimChecker({
      claim,
      passages: sources,
      papers,
      models: opts.models,
      signal: opts.signal,
      step: opts.step,
      perModelTimeoutMs: opts.perModelTimeoutMs,
    }),
  )
  // The verdict may come from the same sentence elsewhere in the paper: it is stored under this one.
  const ai: ClaimCheckerRunResult = {
    ...said,
    output: { ...said.output, result: { ...said.output.result, claimId: claim.id } },
  }

  // Deterministic failures override AI support.
  const status: 'supported' | 'failed' | 'unsure' = !deterministicContentOk
    ? 'failed'
    : ai.verdictStatus

  const results: [CheckResult, CheckResult, CheckResult] = [
    ai.output.result,
    quoteResult,
    numbersResult,
  ]
  const entries: PersistCheckEntry[] = [
    {
      result: ai.output.result,
      verdicts: ai.output.verdicts.length > 0 ? ai.output.verdicts : null,
    },
    { result: quoteResult, verdicts: null },
    { result: numbersResult, verdicts: null },
  ]

  return {
    claim: { ...claim, status },
    deterministic,
    ai,
    results,
    entries,
    status,
    needsSettings: ai.needsSettings,
  }
}

/** The same words and the same sources: what makes two claims one question for the models. */
const questionOf = (claim: Claim) =>
  JSON.stringify([
    plainText(claim.text),
    [...claim.passageIds].sort(),
    [...claim.runIds].sort(),
    [...(claim.proofIds ?? [])].sort(),
  ])

const asking = new WeakMap<BetterSQLite3Database, Map<string, Promise<ClaimCheckerRunResult>>>()

/**
 * A paper often says one thing in several sections. The models would judge each copy anew, and pass
 * one while failing another. So a claim that was never checked takes the verdict of a claim with the
 * same words and sources, also one that is being checked right now. Checking a claim again on
 * purpose always asks the models.
 */
function sameQuestionOnce(db: BetterSQLite3Database, claim: Claim): AskModels {
  return async (ask) => {
    const question = questionOf(claim)
    let running = asking.get(db)
    if (!running) {
      running = new Map()
      asking.set(db, running)
    }
    const resultOf = (id: string) =>
      db
        .select()
        .from(wr_CheckResults)
        .where(eq(wr_CheckResults.id, `${id}:claim`))
        .get()
    if (!resultOf(claim.id)) {
      // One that is cancelled or fails must not take this one with it.
      const before = running.get(question)
      const other = before ? await before.catch(() => null) : null
      if (other && other.verdictStatus !== 'unsure') return other
      for (const row of db.select().from(wr_Claims).all()) {
        if (row.id === claim.id || questionOf(row) !== question) continue
        const known = resultOf(row.id)
        if (known?.verdicts?.length !== 2) continue
        const [a, b] = known.verdicts
        if (!a || !b || a.supports !== b.supports) continue
        return {
          output: {
            result: { claimId: claim.id, check: 'claim', ok: known.ok, detail: known.detail },
            verdicts: known.verdicts,
          },
          verdictStatus: known.ok ? 'supported' : 'failed',
          needsSettings: false,
          errors: [],
        }
      }
    }
    const work = ask()
    running.set(question, work)
    try {
      return await work
    } finally {
      if (running.get(question) === work) running.delete(question)
    }
  }
}

/**
 * Runs the full verification pipeline for a persisted claim and atomically saves all check
 * results and the updated claim status. All port and model awaits finish before the transaction.
 */
export async function verifyAndPersistClaim(
  db: BetterSQLite3Database,
  ports: Ports,
  claimId: ClaimId,
  opts: VerifyClaimOptions,
): Promise<FullClaimVerificationResult> {
  const claim = loadClaim(db, claimId)
  const evaluated = await evaluateClaim(ports, claim, opts, sameQuestionOnce(db, claim))
  const checkedAt = (opts.now ?? Date.now)()

  persistClaimChecks(db, claim, evaluated.entries, evaluated.status, checkedAt)

  return {
    ...evaluated,
    checkedAt,
  }
}
