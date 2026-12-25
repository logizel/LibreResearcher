import {
  type CheckResult,
  type Claim,
  type ClaimCheckerOutput,
  type ClaimId,
  ClaimSchema,
  type Ports,
} from '@libre/contracts'
import { eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { wr_CheckResults, wr_Claims } from '../db/schema'
import { type ResolvedClaimEvidence, resolveClaimEvidence } from './citations'
import { checkNumbersMatch } from './numbersMatch'
import { checkQuoteMatch } from './quoteMatch'
import { statementAsPassage } from './sources'

export interface DeterministicVerificationResult {
  results: [CheckResult, CheckResult, CheckResult]
  nextStatus: 'unchecked' | 'failed'
  evidence: ResolvedClaimEvidence
  untraced: string[]
  sanitizedText: string
}

export interface PersistDeterministicOptions {
  now?: () => number
}

export interface PersistedDeterministicVerification extends DeterministicVerificationResult {
  claim: Claim
  checkedAt: number
}

/**
 * Runs all deterministic checks (citation existence, exact quote match, numerical traceability)
 * for a claim in a single port-resolution pass. Never promotes a claim to `supported`, because
 * `supported` requires the two-family LLM claim checker.
 */
export async function verifyClaimDeterministic(
  ports: Ports,
  claim: Claim,
): Promise<DeterministicVerificationResult> {
  const evidence = await resolveClaimEvidence(ports, claim)
  const quoteResult = checkQuoteMatch(claim, evidence.passages)
  const numbersOutcome = checkNumbersMatch(
    claim,
    [...evidence.passages, ...evidence.proofs.map(statementAsPassage)],
    evidence.runs,
  )
  const results: [CheckResult, CheckResult, CheckResult] = [
    evidence.result,
    quoteResult,
    numbersOutcome.result,
  ]
  const nextStatus = results.some((r) => !r.ok) ? 'failed' : 'unchecked'

  return {
    results,
    nextStatus,
    evidence,
    untraced: numbersOutcome.untraced,
    sanitizedText: numbersOutcome.sanitizedText,
  }
}

export interface PersistCheckEntry {
  result: CheckResult
  verdicts?: ClaimCheckerOutput['verdicts'] | null
}

/** Loads and validates a `wr_claims` row by ID, throwing if missing. */
export function loadClaim(db: BetterSQLite3Database, claimId: ClaimId): Claim {
  const row = db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
  if (!row) {
    throw new Error(`Claim "${claimId}" not found`)
  }
  return ClaimSchema.parse(row)
}

/**
 * Atomically upserts check results (`${claim.id}:${check}`) and updates the claim's status and
 * `updatedAt` timestamp in a single synchronous transaction.
 */
export function persistClaimChecks(
  db: BetterSQLite3Database,
  claim: Claim,
  entries: readonly PersistCheckEntry[],
  nextStatus: Claim['status'],
  checkedAt: number = Date.now(),
): void {
  db.transaction((tx) => {
    for (const { result, verdicts = null } of entries) {
      tx.insert(wr_CheckResults)
        .values({
          id: `${claim.id}:${result.check}`,
          claimId: claim.id,
          sectionId: claim.sectionId,
          check: result.check,
          ok: result.ok,
          detail: result.detail,
          verdicts,
          checkedAt,
        })
        .onConflictDoUpdate({
          target: wr_CheckResults.id,
          set: {
            claimId: claim.id,
            sectionId: claim.sectionId,
            check: result.check,
            ok: result.ok,
            detail: result.detail,
            verdicts,
            checkedAt,
          },
        })
        .run()
    }

    const updated = tx
      .update(wr_Claims)
      .set({
        status: nextStatus,
        updatedAt: checkedAt,
      })
      .where(eq(wr_Claims.id, claim.id))
      .run()

    if (updated.changes === 0) {
      throw new Error(`Claim "${claim.id}" was not found when updating verification status`)
    }
  })
}

/**
 * Atomically upserts the three deterministic check results (`${claim.id}:${check}`) and updates
 * the claim's status and `updatedAt` timestamp in a single synchronous transaction.
 */
export function persistDeterministicChecks(
  db: BetterSQLite3Database,
  claim: Claim,
  outcome: DeterministicVerificationResult,
  checkedAt: number = Date.now(),
): void {
  persistClaimChecks(
    db,
    claim,
    outcome.results.map((result) => ({ result, verdicts: null })),
    outcome.nextStatus,
    checkedAt,
  )
}

/**
 * Loads and validates a claim, resolves external evidence through ports before starting a DB
 * transaction, and atomically persists the deterministic check results and updated claim status.
 */
export async function verifyAndPersistClaimDeterministic(
  db: BetterSQLite3Database,
  ports: Ports,
  claimId: ClaimId,
  opts: PersistDeterministicOptions = {},
): Promise<PersistedDeterministicVerification> {
  const claim = loadClaim(db, claimId)

  // Resolve all async port calls before opening the synchronous SQLite transaction.
  const outcome = await verifyClaimDeterministic(ports, claim)
  const checkedAt = (opts.now ?? Date.now)()

  persistDeterministicChecks(db, claim, outcome, checkedAt)

  return {
    ...outcome,
    claim: { ...claim, status: outcome.nextStatus },
    checkedAt,
  }
}
