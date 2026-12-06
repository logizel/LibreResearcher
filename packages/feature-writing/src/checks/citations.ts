import type { CheckResult, Claim, Passage, PassageId, Ports, Run, RunId } from '@libre/contracts'

export interface ResolvedClaimEvidence {
  passages: Passage[]
  runs: Run[]
  missingPassageIds: PassageId[]
  missingRunIds: RunId[]
  result: CheckResult
}

/**
 * Resolves a claim's cited passages and experiment runs through ports, preserving input order.
 * Passages that are unknown or hidden (`hiddenTextFlag`) are excluded from `passages` and
 * recorded in `missingPassageIds`.
 */
export async function resolveClaimEvidence(
  ports: Ports,
  claim: Claim,
): Promise<ResolvedClaimEvidence> {
  const [passageEntries, runEntries] = await Promise.all([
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

  const result = buildCitationResult(claim, missingPassageIds, missingRunIds)
  return { passages, runs, missingPassageIds, missingRunIds, result }
}

function buildCitationResult(
  claim: Claim,
  missingPassageIds: PassageId[],
  missingRunIds: RunId[],
): CheckResult {
  if (claim.passageIds.length === 0 && claim.runIds.length === 0) {
    return {
      claimId: claim.id,
      check: 'claim',
      ok: false,
      detail: 'Claim has no passage or run citations.',
    }
  }

  const problems: string[] = []
  if (missingPassageIds.length > 0) {
    problems.push(`missing or hidden passages: ${missingPassageIds.join(', ')}`)
  }
  if (missingRunIds.length > 0) {
    problems.push(`missing runs: ${missingRunIds.join(', ')}`)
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
    detail: `Resolved ${claim.passageIds.length} passage(s) and ${claim.runIds.length} run(s).`,
  }
}
