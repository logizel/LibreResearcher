import fs from 'node:fs'
import path from 'node:path'
import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { latestReadySetup } from '../src/db/store'
import { createExperimentJob, createStartJob } from '../src/jobs/experiment'
import { createPorts } from '../src/ports'
import type { SetupProposal } from '../src/protocol'
import type { Sandbox, ScriptRun } from '../src/sandbox'
import { experimentsModule } from '../src/worker'
import { setup } from './setup'

const gapId = fixtures.gaps[0].id
type Answer = { code?: number; stderr?: string; timedOut?: boolean; metrics?: object }

/** Docker without Docker: `answer` says how each script of the agent ends. */
function start(fakeScript: object[], answer: (run: ScriptRun) => Answer) {
  const runs: ScriptRun[] = []
  const installs: string[][] = []
  const sandbox: Sandbox = {
    status: async () => ({
      state: 'ready',
      platform: 'linux',
      detail: null,
      serverVersion: '28',
      distro: null,
    }),
    ensureImage: async () => {},
    ensureLeanImage: async () => {},
    runLean: async () => {
      throw new Error('not used')
    },
    ensureEnv: async (spec) => {
      installs.push(spec.requirements)
      return { python: '3.12.16', packages: {}, volume: 'v', hash: 'h' }
    },
    async runScript(run) {
      runs.push(run)
      const { code = 0, stderr = '', timedOut = false, metrics } = answer(run)
      const source = (target: string) => run.mounts.find((m) => m.target === target)?.source ?? ''
      // The fake method hands what it was told to the fake eval.py.
      if (run.script === '/work/method.py') {
        fs.writeFileSync(path.join(source('/out'), 'env.json'), JSON.stringify(run.env))
      }
      if (run.script === '/work/eval.py' && code === 0 && metrics) {
        fs.writeFileSync(path.join(source('/metrics'), 'metrics.json'), JSON.stringify(metrics))
      }
      return { code, stdout: '', stderr, timedOut }
    },
    cleanupJob: async () => {},
  }
  const deps = { sandbox: () => sandbox }
  const env = setup({
    module: { ...experimentsModule, jobs: [createStartJob(deps), createExperimentJob(deps)] },
    fakeScript: fakeScript.map((x) => JSON.stringify(x)),
  })
  env.runner.enqueue('experiments', 'experiments.start', { gapId })
  const job = () => env.runner.list().find((j) => j.type === 'experiments.start')
  const pending = () => env.runner.listApprovals('pending')
  const approve = async () => {
    env.runner.respond(pending()[0]?.id ?? '', { decision: 'approved' })
    await env.runner.tick()
  }
  return { ...env, runs, installs, job, pending, approve }
}

/** What the fake method was told, read by the fake eval.py from its predictions. */
const toldTo = (run: ScriptRun) =>
  JSON.parse(
    fs.readFileSync(
      path.join(run.mounts.find((m) => m.target === '/predictions')?.source ?? '', 'env.json'),
      'utf8',
    ),
  ) as Record<string, string>

const scriptText = (run: ScriptRun) =>
  fs.readFileSync(run.mounts.find((m) => m.target === run.script)?.source ?? '', 'utf8')

const draft = (method: string, more: object = {}) => ({
  design: 'improve',
  metric: 'score',
  goal: 'maximize',
  requirements: ['numpy==2.3.5'],
  method: `${method} LR_SEED`,
  eval: 'LR_SPLIT',
  fit: 'fits',
  ...more,
})
const ok = (run: ScriptRun): Answer =>
  run.script === '/work/eval.py' ? { metrics: { score: 0.5 } } : {}

describe('the trial of a drafted setup', () => {
  it('gives a crash back to the agent, and shows the researcher only scripts that ran', async () => {
    // Both setups of the first grokking run crashed at the baseline, after the approval.
    const t = start([draft('BROKEN'), draft('FIXED')], (run) =>
      scriptText(run).includes('BROKEN') ? { code: 1, stderr: 'NameError: np' } : ok(run),
    )
    await t.runner.tick()
    const proposal = t.pending()[0]?.payload as SetupProposal
    expect(proposal.files['method.py']).toContain('FIXED')
    expect(proposal.trial).toMatchObject({ ok: true })
    // Before the approval nothing of the agent's reaches the internet, and it gets little time.
    expect(t.runs.length).toBeGreaterThan(0)
    for (const run of t.runs) {
      expect(run.network).toBe(false)
      expect(run.env.LR_TRIAL).toBe('1')
      expect(run.timeoutMs).toBeLessThanOrEqual(3 * 60_000)
    }
    expect(fs.readdirSync(path.join(t.project.dir, 'experiments', 'trials'))).toEqual([])
    const failed = t.project.sqlite
      .prepare("select detail from core_audit where action = 'experiment.trial.failed'")
      .get() as { detail: string }
    expect(failed.detail).toContain('NameError: np')
  })

  it('stops after three drafts that crash, says why, and asks nothing', async () => {
    const t = start([draft('A'), draft('B'), draft('C')], () => ({ code: 1, stderr: 'boom' }))
    await t.runner.tick()
    expect(t.pending()).toHaveLength(0)
    expect(t.job()).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/3 times.*boom/s),
    })
  })

  it('does not install an unknown package before the approval', async () => {
    const t = start([draft('A', { requirements: ['nunpy==1.0.0'] })], ok)
    await t.runner.tick()
    expect(t.installs).toEqual([])
    expect(t.runs).toEqual([])
    expect((t.pending()[0]?.payload as SetupProposal | undefined)?.trial).toMatchObject({
      ok: false,
      message: expect.stringContaining('nunpy'),
    })
  })

  it('says that it could not try a setup whose prepare.py needs the internet', async () => {
    const t = start([draft('A', { prepare: 'download' })], (run) =>
      run.script === '/work/prepare.py'
        ? { code: 1, stderr: 'URLError: Temporary failure in name resolution' }
        : ok(run),
    )
    await t.runner.tick()
    expect((t.pending()[0]?.payload as SetupProposal | undefined)?.trial).toMatchObject({
      ok: false,
      message: expect.stringContaining('needs the internet'),
    })
  })
})

describe('a baseline that never learned', () => {
  it('stops there, and asks about a repaired setup instead of trying changes on it', async () => {
    const sanity = { metric: 'val_accuracy', op: '>=', value: 0.9 }
    const change = { rationale: 'more', method: 'CHANGED LR_SEED' }
    const t = start([draft('LAZY', { sanity }), draft('GOOD', { sanity }), change], (run) => {
      if (run.script !== '/work/eval.py') return {}
      const lazy = t.project.sqlite.prepare('select count(*) c from exp_setups').get() as {
        c: number
      }
      return { metrics: { score: 0.5, val_accuracy: lazy.c < 2 ? 0.11 : 0.97 } }
    })
    await t.runner.tick()
    await t.approve()
    const [second] = t.pending()
    expect(second?.key).toBe('setup#2')
    expect((second?.payload as SetupProposal | undefined)?.notes).toMatch(
      /val_accuracy is 0\.11, not/,
    )
    expect((second?.payload as SetupProposal | undefined)?.files['method.py']).toContain('GOOD')
    const setups = t.project.sqlite
      .prepare('select status, error from exp_setups order by created_at, id')
      .all() as { status: string; error: string | null }[]
    expect(setups[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('did not pass'),
    })
    // One baseline, and no change on top of it.
    expect(t.project.sqlite.prepare('select count(*) c from exp_runs').get()).toEqual({ c: 1 })
  })
})

describe('a comparison', () => {
  const comparison = {
    ...draft('LR_CONDITION LR_SETTING'),
    design: 'compare',
    question: 'Does Adam shorten the delay?',
    metric: 'delay',
    goal: 'minimize',
    sanity: { metric: 'val_accuracy', op: '>=', value: 0.9 },
    conditions: [
      { name: 'GD', settings: [{ lr: 1 }, { lr: 10 }] },
      { name: 'Adam', settings: [{ lr: 0.01 }, { lr: 0.03 }] },
      { name: 'No decay', settings: [{ lr: 1 }, { lr: 10 }] },
    ],
  }
  // What the first grokking run found by hand: GD with a 10 times larger step is as fast as Adam.
  const DELAY: Record<string, number> = { 'GD 1': 1175, 'GD 10': 150, 'Adam 0.01': 400 }
  const measure = (run: ScriptRun): Answer => {
    if (run.script !== '/work/eval.py') return {}
    const told = toldTo(run)
    const { lr } = JSON.parse(told.LR_SETTING ?? '{}') as { lr: number }
    // The fastest setting of all never learned: it must not win.
    const learned = told.LR_CONDITION !== 'No decay' && !(told.LR_CONDITION === 'GD' && lr === 0)
    const delay = (DELAY[`${told.LR_CONDITION} ${lr}`] ?? 135) + (Number(told.LR_SEED) % 5)
    return { metrics: { delay, val_accuracy: learned ? 0.99 : 0.1 } }
  }

  it('tunes every condition alike, measures each on fresh seeds, and tests the difference', async () => {
    const t = start([comparison], measure)
    await t.runner.tick()
    const proposal = t.pending()[0]?.payload as SetupProposal
    expect(proposal).toMatchObject({ design: 'compare', trial: { ok: true } })
    // The trial ran every condition once.
    expect(new Set(t.runs.map((r) => r.env.LR_CONDITION).filter(Boolean)).size).toBe(3)

    t.runs.length = 0
    await t.approve()
    expect(t.job()?.error ?? null).toBeNull()
    const rows = t.project.sqlite
      .prepare('select condition, purpose, kept, samples, verdict from exp_runs order by seq')
      .all() as {
      condition: string
      purpose: string
      kept: number
      samples: string
      verdict: string | null
    }[]
    expect(rows.filter((r) => r.purpose === 'tuning')).toHaveLength(6)
    const results = rows.filter((r) => r.purpose === 'result')
    // The condition that never learned is measured too: that it does not learn is a finding.
    expect(results.map((r) => r.condition)).toEqual([
      'GD (lr=10)',
      'Adam (lr=0.03)',
      'No decay (lr=1)',
    ])
    expect(JSON.parse(results[0]?.samples ?? '{}').delay).toHaveLength(5)
    expect(results[0]?.verdict).toContain('Against “Adam (lr=0.03)”: the difference of 15 holds up')
    // Its delay means nothing. The two are compared on the check instead.
    expect(results[0]?.verdict).toMatch(
      /Against “No decay \(lr=1\)”, by val_accuracy: the difference is 0\.89/,
    )
    expect(results[2]?.verdict).toMatch(
      /passed the setup's own check on 0 of 5 seeds .*so its delay is not a result/,
    )
    expect(results[2]?.verdict).not.toMatch(/by delay|difference of -?1\d /)

    // A result never uses a seed that chose its settings, and all conditions share the seeds.
    const seeds = (names: string[]) =>
      new Set(
        t.runs
          .filter((r) => r.script === '/work/method.py' && names.includes(r.env.LR_CONDITION ?? ''))
          .map((r) => r.env.LR_SEED),
      )
    expect(seeds(['GD'])).toEqual(new Set(['1001', '1002', '1', '2', '3', '4', '5']))
    expect(seeds(['Adam'])).toEqual(seeds(['GD']))
    // eval.py is not told which condition it scores.
    expect(t.runs.some((r) => r.script === '/work/eval.py' && 'LR_CONDITION' in r.env)).toBe(false)
  })

  it('gives the paper the conditions and the tested difference', async () => {
    const t = start([comparison], measure)
    await t.runner.tick()
    await t.approve()
    const runs = await createPorts(t.context).runs?.listRuns()
    const result = runs?.find((r) => r.condition === 'Adam (lr=0.03)' && r.purpose === 'result')
    expect(result?.verdict).toContain('the difference of -15 holds up')
    // Which scores, and which way round: a draft once paired these with the validation scores.
    expect(result?.verdict).toContain(
      'Each difference is this condition minus the other, on the held-out test data.',
    )
    expect(result?.metrics.test_delay).toBeDefined()
    // A paper on another gap must be able to leave these runs out.
    expect(result?.gapId).toBe(gapId)
    // What the paper's method section is written from, and checked against: what really ran.
    expect(result?.setup?.summary).toContain('Adam')
    expect(result?.setup?.summary).toContain('val_accuracy >= 0.9')
    expect(result?.setup?.summary).toContain('numpy')
    expect(result?.setup?.scripts).toContain('method.py')
    expect(result?.setup?.scripts).toContain('eval.py')
    // The agent's notes tell the story of earlier attempts, so they are left out.
    expect(JSON.stringify(result?.setup)).not.toContain('How the data fits')
    // Another area that asks for an experiment on this gap gets a new one, not these runs again.
    expect(latestReadySetup(t.project.db, gapId)).toBeNull()
  })

  it('tells the agent every metric when nothing learned, so it can see what went wrong', async () => {
    const t = start([comparison, comparison], (run) =>
      run.script === '/work/eval.py'
        ? { metrics: { delay: 4000, val_accuracy: 0.1, train_accuracy: 0.98 } }
        : {},
    )
    await t.runner.tick()
    await t.approve()
    const { detail } = t.project.sqlite
      .prepare("select detail from core_audit where action = 'experiment.setup.repair'")
      .get() as { detail: string }
    // It memorized and did not generalize: another problem than a network that learned nothing.
    expect(detail).toContain('GD (lr=10): delay=4000, val_accuracy=0.1, train_accuracy=0.98')
  })

  it('asks again when the metric that decides is only the check that a run worked', async () => {
    const wrong = { ...comparison, metric: 'val_accuracy', goal: 'maximize' }
    const t = start([wrong, comparison], measure)
    await t.runner.tick()
    expect((t.pending()[0]?.payload as SetupProposal | undefined)?.metric).toBe('delay')
    const { detail } = t.project.sqlite
      .prepare("select detail from core_audit where action = 'experiment.trial.failed'")
      .get() as { detail: string }
    expect(detail).toContain('Does Adam shorten the delay?')

    // It may be right: an agent that stays with it is shown to the researcher, with a note.
    const same = start([wrong, wrong], measure)
    await same.runner.tick()
    const proposal = same.pending()[0]?.payload as SetupProposal | undefined
    expect(proposal?.metric).toBe('val_accuracy')
    expect(proposal?.notes).toMatch(/Check that “val_accuracy” is what the question asks about/)
  })

  it('does not let the agent repeat settings that all just failed', async () => {
    const withSettings = (settings: object[]) => ({
      ...comparison,
      conditions: ['clean', 'noisy'].map((name) => ({ name, settings })),
    })
    const weak = withSettings([
      { lr: 0.01, wd: 0.01 },
      { lr: 0.03, wd: 0.01 },
    ])
    const strong = withSettings([
      { lr: 0.01, wd: 0.01 },
      { lr: 0.01, wd: 1 },
    ])
    const t = start([weak, weak, strong], (run) =>
      run.script === '/work/eval.py' ? { metrics: { delay: 9, val_accuracy: 0 } } : {},
    )
    await t.runner.tick()
    await t.approve()
    const second = t.pending()[0]?.payload as SetupProposal | undefined
    expect(second?.conditions?.[0]?.settings).toContainEqual({ lr: 0.01, wd: 1 })
    const { detail } = t.project.sqlite
      .prepare("select detail from core_audit where action = 'experiment.trial.failed'")
      .get() as { detail: string }
    expect(detail).toMatch(/already failed/)
    // It names what never changed, the likely cause.
    expect(detail).toContain('wd was 0.01 in all of them')
    expect(detail).not.toContain('lr was')
  })
})
