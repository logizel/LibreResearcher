import {
  type Claim,
  ClaimIdSchema,
  newId,
  PassageIdSchema,
  ProofIdSchema,
  RunIdSchema,
  SectionIdSchema,
  type ToolContext,
} from '@libre/contracts'
import { type ToolSet, tool } from 'ai'
import { z } from 'zod'
import { evaluateClaim, verifyAndPersistClaim } from '../checks/verifyClaim'

export const VerifyToolInputSchema = z
  .object({
    claimId: ClaimIdSchema.optional().describe(
      'Existing claim ID to verify and persist in the project database.',
    ),
    text: z
      .string()
      .min(1)
      .optional()
      .describe('Inline claim text to self-check when claimId is not provided.'),
    passageIds: z
      .array(PassageIdSchema)
      .optional()
      .describe('Cited passage IDs when self-checking inline text.'),
    runIds: z
      .array(RunIdSchema)
      .optional()
      .describe('Cited experiment run IDs when self-checking inline text.'),
    proofIds: z
      .array(ProofIdSchema)
      .optional()
      .describe('Cited machine-checked theorem IDs when self-checking inline text.'),
  })
  .refine(
    (value) => value.claimId !== undefined || value.text !== undefined,
    'Provide either claimId or inline text to verify.',
  )

export type VerifyToolInput = z.infer<typeof VerifyToolInputSchema>

/**
 * Worker-side tools exposed by `writingModule.tools(ctx)` for agent self-verification.
 */
export function createWritingTools(ctx: ToolContext): ToolSet {
  return {
    verify: tool({
      description:
        'Verify a claim against its cited literature passages, experiment runs and machine-checked theorems (citation existence, exact quotes, numbers match, and two-family claim support).',
      inputSchema: VerifyToolInputSchema,
      execute: async (input) => {
        if (input.claimId !== undefined) {
          const outcome = await verifyAndPersistClaim(ctx.db, ctx.ports, input.claimId, {
            models: ctx.models,
            signal: ctx.signal,
            step: () => ctx.step(),
          })
          ctx.audit({
            actor: 'agent',
            action: 'writing.tool.verify',
            model: null,
            promptHash: null,
            detail: { claimId: input.claimId, status: outcome.status, persisted: true },
          })
          return {
            claimId: input.claimId,
            status: outcome.status,
            results: outcome.results,
            needsSettings: outcome.needsSettings,
            untraced: outcome.deterministic.untraced,
            sanitizedText: outcome.deterministic.sanitizedText,
          }
        }

        const inlineClaim: Claim = {
          id: ClaimIdSchema.parse(newId('clm')),
          sectionId: SectionIdSchema.parse(newId('sec')),
          text: input.text ?? '',
          passageIds: input.passageIds ?? [],
          runIds: input.runIds ?? [],
          proofIds: input.proofIds ?? [],
          status: 'unchecked',
        }

        const outcome = await evaluateClaim(ctx.ports, inlineClaim, {
          models: ctx.models,
          signal: ctx.signal,
          step: () => ctx.step(),
        })
        ctx.audit({
          actor: 'agent',
          action: 'writing.tool.verify',
          model: null,
          promptHash: null,
          detail: { status: outcome.status, persisted: false },
        })
        return {
          claimId: null,
          status: outcome.status,
          results: outcome.results,
          needsSettings: outcome.needsSettings,
          untraced: outcome.deterministic.untraced,
          sanitizedText: outcome.deterministic.sanitizedText,
        }
      },
    }),
  }
}
