import type { CheckResult, Claim, ClaimId, ModelRegistry, Ports } from '@libre/contracts'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { type ClaimCheckerRunResult, runClaimChecker } from './claimChecker'
import { countNumbers, hasPlaceholder } from './numbersMatch'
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

  // Run-only claims (no accessible literature passages) cannot claim AI literature support. One
  // that states a number, every number traced to a cited run's metrics, is proven by the run
  // itself, such as "accuracy of 0.956" citing a run whose metrics hold 0.956.
  if (deterministic.evidence.passages.length === 0) {
    const provenByRuns =
      deterministicContentOk &&
      deterministic.evidence.runs.length > 0 &&
      countNumbers(claim.text) > 0 &&
      !hasPlaceholder(claim.text)
    const noPassagesResult: CheckResult = provenByRuns
      ? {
          claimId: claim.id,
          check: 'claim',
          ok: true,
          detail: 'Every number matches a metric of the cited experiment runs.',
        }
      : {
          claimId: claim.id,
          check: 'claim',
          ok: false,
          detail: 'No accessible literature passages cited for AI claim verification.',
        }
    const status: 'supported' | 'failed' | 'unsure' = provenByRuns
      ? 'supported'
      : deterministicContentOk
        ? 'unsure'
        : 'failed'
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
    passages: deterministic.evidence.passages,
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
