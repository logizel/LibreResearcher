import type {
  CheckResult,
  Claim,
  Passage,
  PassageId,
  Ports,
  Proof,
  ProofId,
  Run,
  RunId,
} from '@libre/contracts'

export interface ResolvedClaimEvidence {
  passages: Passage[]
  runs: Run[]
  /** Only theorems whose proof Lean's kernel accepted. */
  proofs: Proof[]
  missingPassageIds: PassageId[]
  missingRunIds: RunId[]
  result: CheckResult
}

/**
 * Resolves a claim's cited passages and experiment runs through ports, preserving input order.
 * Passages that are unknown or hidden (`hiddenTextFlag`) are excluded from `passages` and
 * recorded in `missingPassageIds`. A cited theorem without an accepted proof fails the claim: no
 * model is asked whether it might be true.
 */
export async function resolveClaimEvidence(
  ports: Ports,
  claim: Claim,
): Promise<ResolvedClaimEvidence> {
  const [passageEntries, runEntries, proofEntries] = await Promise.all([
    Promise.all(
      claim.passageIds.map(async (id) => ({
        id,
        passage: await ports.passages.getPassage(id),
      })),
    ),
    Promise.all(
      claim.runIds.map(async (id) => ({
        id,
        run: await ports.runs.getRun(id),
      })),
    ),
    Promise.all(
      (claim.proofIds ?? []).map(async (id) => ({
        id,
        proof: (await ports.runs.getProof?.(id)) ?? null,
      })),
    ),
  ])

  const passages: Passage[] = []
  const missingPassageIds: PassageId[] = []
  for (const { id, passage } of passageEntries) {
    if (passage && !passage.hiddenTextFlag) passages.push(passage)
    else missingPassageIds.push(id)
  }

  const runs: Run[] = []
  const missingRunIds: RunId[] = []
  for (const { id, run } of runEntries) {
    if (run) runs.push(run)
    else missingRunIds.push(id)
  }

  const proofs: Proof[] = []
  const missingProofIds: ProofId[] = []
  const notProved: string[] = []
  for (const { id, proof } of proofEntries) {
    if (!proof) missingProofIds.push(id)
    else if (proof.status !== 'verified') notProved.push(proof.theorem)
    else proofs.push(proof)
  }

  const problems = [
    ...(missingPassageIds.length > 0
      ? [`missing or hidden passages: ${missingPassageIds.join(', ')}`]
      : []),
    ...(missingRunIds.length > 0 ? [`missing runs: ${missingRunIds.join(', ')}`] : []),
    ...(missingProofIds.length > 0 ? [`missing theorems: ${missingProofIds.join(', ')}`] : []),
    ...(notProved.length > 0 ? [`theorems that are not proved: ${notProved.join(', ')}`] : []),
  ]
  const result = buildCitationResult(claim, problems)
  return { passages, runs, proofs, missingPassageIds, missingRunIds, result }
}

function buildCitationResult(claim: Claim, problems: string[]): CheckResult {
  const theorems = claim.proofIds?.length ?? 0
  if (claim.passageIds.length + claim.runIds.length + theorems === 0) {
    return {
      claimId: claim.id,
      check: 'claim',
      ok: false,
      detail: 'Claim has no passage or run citations.',
    }
  }

  if (problems.length > 0) {
    return {
      claimId: claim.id,
      check: 'claim',
      ok: false,
      detail: `Unresolved citations (${problems.join('; ')}).`,
    }
  }

  return {
    claimId: claim.id,
    check: 'claim',
    ok: true,
    detail: `Resolved ${claim.passageIds.length} passage(s) and ${claim.runIds.length} run(s)${theorems > 0 ? `, and ${theorems} machine-checked theorem(s)` : ''}.`,
  }
}
