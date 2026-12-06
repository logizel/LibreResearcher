import { type FeatureModule, type JobHandler, type ProgressData, sharedJob } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { z } from 'zod'
import { literatureSeedJobs, literatureSeedQueries } from './literature'

// The desktop app's own module, for its tests. It exercises everything a feature area can use, so
// these tests do not depend on any area's code. Loaded with LR_TEST_MODULE=1, never in a packaged
// app: electron-builder.yml leaves the built file out.

const items = sqliteTable('test_items', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
})

const Label = z.object({ label: z.string() })

/** Asks for an approval, then stores and announces one row. */
const demo: JobHandler<z.infer<typeof Label>> = {
  type: 'test.demo',
  input: Label,
  async run(ctx, { label }) {
    const now: ProgressData = { source: 'arxiv', paper: { title: label }, done: 1, total: 2 }
    ctx.progress('starting', now)
    const outcome = ctx.approval('confirm', 'generic', { label })
    if (outcome.status === 'rejected') return
    if (ctx.getCheckpoint() !== null) return
    ctx.db.insert(items).values({ id: ctx.jobId, label }).onConflictDoNothing().run()
    ctx.audit({
      actor: 'system',
      action: 'demo.done',
      model: null,
      promptHash: null,
      detail: { label },
    })
    ctx.checkpoint({ done: true })
    ctx.dataChanged('items')
  },
}

/** Starts another job of this module, and one of an area that may not have built it yet. */
const parent: JobHandler<null> = {
  type: 'test.parent',
  input: z.null(),
  async run(ctx) {
    ctx.enqueue('child', { module: 'test', type: 'test.demo', input: { label: 'from parent' } })
    ctx.enqueue('draft', sharedJob('writing.draft', { gapId: fixtures.gaps[0].id }))
  },
}

export const testModule: FeatureModule = {
  id: 'test',
  tablePrefix: 'test_',
  jobs: [demo, parent, ...literatureSeedJobs],
  queries: {
    ...literatureSeedQueries,
    'items.list': {
      input: z.undefined(),
      run: (ctx) => ctx.db.select().from(items).all(),
    },
    'items.add': {
      input: Label,
      run(ctx, { label }) {
        ctx.db.insert(items).values({ id: crypto.randomUUID(), label }).run()
        ctx.dataChanged('items')
      },
    },
    /** Answers with the same bytes, as a view into a larger buffer. */
    'bytes.echo': {
      input: z.instanceof(Uint8Array),
      run: (_ctx, bytes) => ({ bytes: Buffer.concat([Buffer.from('secret'), bytes]).subarray(6) }),
    },
    'file.read': { input: z.string(), run: (ctx, file) => ctx.readFile(file) },
    'chosen.gap': { input: z.undefined(), run: (ctx) => ctx.ports.ideas.getChosenGap() },
    context: {
      input: z.undefined(),
      run: (ctx) => ({
        projectDir: ctx.projectDir,
        dataDir: ctx.dataDir,
        settings: ctx.settings,
        hasCoreKey: ctx.secret('core') !== null,
      }),
    },
    /** A mistake: the answer holds a source key. */
    'secret.leak': { input: z.undefined(), run: (ctx) => ({ url: `?key=${ctx.secret('core')}` }) },
    'secret.throw': {
      input: z.undefined(),
      run: (ctx) => {
        throw new Error(`failed with ${ctx.secret('core')}`)
      },
    },
    /** Never ends by itself. */
    hang: { input: z.undefined(), run: () => new Promise(() => {}) },
    function: { input: z.undefined(), run: () => () => 'not plain data' },
  },
}
