import type { QueryHandler } from '@libre/contracts'
import { z } from 'zod'
import { getRunRow, getSetup, listSetupSummaries, runsOf, toRunSummary } from './db/store'
import { createDocker } from './docker/cli'
import { dockerStatus } from './docker/status'
import type { GapsAnswer, RunSummary } from './protocol'

const MAX_LOG_BYTES = 256 * 1024

/** Screens call these without input, or with `{}`. */
const NoInput = z.object({}).strict().optional()
type NoInput = z.infer<typeof NoInput>

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

// biome-ignore lint/suspicious/noExplicitAny: handlers have different input types, as in FeatureModule
export const queries: Record<string, QueryHandler<any>> = {
  'docker.status': {
    // `check` only makes the screen ask again.
    input: z.object({ check: z.number().optional() }).optional(),
    maxMs: 30_000,
    run: (ctx) => dockerStatus(createDocker(), { signal: ctx.signal }),
  } satisfies QueryHandler<{ check?: number } | undefined>,

  'gaps.list': {
    input: NoInput,
    async run(ctx): Promise<GapsAnswer> {
      try {
        const [gaps, chosen] = await Promise.all([
          ctx.ports.ideas.listGaps(),
          ctx.ports.ideas.getChosenGap(),
        ])
        return {
          gaps: gaps.map((g) => ({ id: g.id, kind: g.kind, description: g.description })),
          chosenId: chosen?.id ?? null,
          error: null,
        }
      } catch (e) {
        return { gaps: [], chosenId: null, error: messageOf(e) }
      }
    },
  } satisfies QueryHandler<NoInput>,

  'setups.list': {
    input: NoInput,
    run: (ctx) => listSetupSummaries(ctx.db),
  } satisfies QueryHandler<NoInput>,

  'runs.list': {
    input: z.object({ setupId: z.string() }),
    run: (ctx, { setupId }): RunSummary[] => {
      const metric = getSetup(ctx.db, setupId)?.metric
      return runsOf(ctx.db, setupId).map((row) => toRunSummary(row, metric))
    },
  } satisfies QueryHandler<{ setupId: string }>,

  /** The end of a run's log, as text. */
  'run.log': {
    input: z.object({ runId: z.string() }),
    async run(ctx, { runId }) {
      const row = getRunRow(ctx.db, runId)
      if (!row) throw new Error('No such run.')
      const bytes = await ctx.readFile(row.logPath).catch(() => null)
      if (!bytes) return { text: '', truncated: false }
      const truncated = bytes.byteLength > MAX_LOG_BYTES
      const kept = truncated ? bytes.subarray(bytes.byteLength - MAX_LOG_BYTES) : bytes
      return { text: new TextDecoder().decode(kept), truncated }
    },
  } satisfies QueryHandler<{ runId: string }>,
}
