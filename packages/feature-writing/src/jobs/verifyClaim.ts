import { CheckResultSchema, ClaimIdSchema, ClaimSchema, type JobHandler } from '@libre/contracts'
import { z } from 'zod'
import { verifyAndPersistClaim } from '../checks/verifyClaim'

export const VerifyClaimJobInputSchema = z.object({
  claimId: ClaimIdSchema,
})
export type VerifyClaimJobInput = z.infer<typeof VerifyClaimJobInputSchema>

export const VerifyClaimJobOutputSchema = z.object({
  claimId: ClaimIdSchema,
  status: ClaimSchema.shape.status,
  results: z.array(CheckResultSchema),
  needsSettings: z.boolean(),
  checkedAt: z.number(),
})
export type VerifyClaimJobOutput = z.infer<typeof VerifyClaimJobOutputSchema>

/**
 * Verifies one persisted claim through deterministic checks and the two-family AI claim checker,
 * persists check results and claim status, audits once via checkpoint, and notifies open screens.
 */
export const verifyClaimJob: JobHandler<VerifyClaimJobInput> = {
  type: 'writing.verifyClaim',
  input: VerifyClaimJobInputSchema,
  async run(ctx, { claimId }) {
    ctx.progress('Resolving evidence and running claim verification', { claimId })

    const outcome = await verifyAndPersistClaim(ctx.db, ctx.ports, claimId, {
      models: ctx.models,
      signal: ctx.signal,
      step: () => ctx.step(),
    })

    if (ctx.getCheckpoint() === null) {
      ctx.audit({
        actor: 'agent',
        action: 'writing.claim.verified',
        model: null,
        promptHash: null,
        detail: {
          claimId,
          status: outcome.status,
          needsSettings: outcome.needsSettings,
        },
      })
      ctx.checkpoint({
        claimId,
        status: outcome.status,
        checkedAt: outcome.checkedAt,
      })
    }

    ctx.dataChanged('claims')
    ctx.dataChanged('checks')
    ctx.progress(`Verification complete (${outcome.status})`, {
      claimId,
      status: outcome.status,
    })

    return VerifyClaimJobOutputSchema.parse({
      claimId,
      status: outcome.status,
      results: outcome.results,
      needsSettings: outcome.needsSettings,
      checkedAt: outcome.checkedAt,
    })
  },
}
