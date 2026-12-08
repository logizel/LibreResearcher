import type {
  CheckResult,
  Claim,
  ClaimId,
  ModelRegistry,
  PaperId,
  Passage,
  PassageId,
  Ports,
  Run,
} from '@libre/contracts'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { type ClaimCheckerRunResult, runClaimChecker } from './claimChecker'
import {
  type DeterministicVerificationResult,
  loadClaim,
  type PersistCheckEntry,
  persistClaimChecks,
  verifyClaimDeterministic,
} from './verifyDeterministic'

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
 * An experiment run as a source the two checker models can read: what changed and what it scored.
 * A claim about the project's own results cites runs, not papers, and is checked against them.
 */
export function runAsPassage(run: Run): Passage {
  const metrics = Object.entries(run.metrics)
    .map(([k, v]) => `${k} = ${v}`)
    .join(', ')
  const change = run.methodDiff.trim().slice(0, 2000) || 'none; this is the baseline.'
  return {
    id: run.id as unknown as PassageId,
    paperId: 'experiment' as PaperId,
    section: 'Experiment run of this project',
    text: [
      `An experiment run of this project. The researcher ${run.kept ? 'kept' : 'discarded'} its change.`,
      `Metrics: ${metrics || 'none'}.`,
      `Change to the method: ${change}`,
    ].join('\n'),
    page: 0,
    bbox: null,
    kind: 'text',
    hiddenTextFlag: false,
  }
}

/**
 * Evaluates a claim through deterministic checks and (when citations resolve and accessible
 * passages exist) the two-family AI claim checker, without touching the database.
 */
export async function evaluateClaim(
  ports: Ports,
  claim: Claim,
  opts: Omit<VerifyClaimOptions, 'now'>,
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

  // What the two models read: the cited passages, and the cited runs written out as text.
  const sources = [
    ...deterministic.evidence.passages,
    ...deterministic.evidence.runs.map(runAsPassage),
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

  const ai = await runClaimChecker({
    claim,
    passages: sources,
    models: opts.models,
    signal: opts.signal,
    step: opts.step,
    perModelTimeoutMs: opts.perModelTimeoutMs,
  })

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
  const evaluated = await evaluateClaim(ports, claim, opts)
  const checkedAt = (opts.now ?? Date.now)()

  persistClaimChecks(db, claim, evaluated.entries, evaluated.status, checkedAt)

  return {
    ...evaluated,
    checkedAt,
  }
}
