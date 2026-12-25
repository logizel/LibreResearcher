import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fixtures } from '@libre/contracts/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createExperimentJob, createStartJob } from '../src/jobs/experiment'
import type { RunSummary, SetupProposal } from '../src/protocol'
import type { Sandbox, ScriptRun } from '../src/sandbox'
import { experimentsModule } from '../src/worker'
import { setup } from './setup'

const gapId = fixtures.gaps[0].id
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

/**
 * Docker without Docker. A method "predicts" the number after `SCORE =` in its text; eval.py
 * reports it as the metric `score`. A method with `CRASH` in it exits with code 1.
 */
function fakeSandbox() {
  const runs: ScriptRun[] = []
  const source = (run: ScriptRun, target: string) => {
    const mount = run.mounts.find((m) => m.target === target)
    if (!mount) throw new Error(`${run.name} has no ${target}`)
    return mount.source
  }
  const sandbox: Sandbox = {
    status: async () => ({
      state: 'ready',
      platform: 'linux',
      detail: null,
      serverVersion: '28.0.0',
      distro: null,
    }),
    ensureImage: async () => {},
    ensureLeanImage: async () => {},
    runLean: async () => {
      throw new Error('not used')
    },
    ensureEnv: async () => ({
      python: '3.12.16',
      packages: { numpy: '2.3.5' },
      volume: 'lr-env-test',
      hash: 'test',
    }),
    async runScript(run) {
      runs.push(run)
      if (run.script === '/work/method.py') {
        const text = fs.readFileSync(source(run, '/work/method.py'), 'utf8')
        if (text.includes('CRASH')) return { code: 1, stdout: '', stderr: 'boom', timedOut: false }
        // NOISE = [..] scores differently per seed, as a method with randomness does.
        const noise = /NOISE = (\[[^\]]*\])/.exec(text)?.[1]
        const seed = Number(run.env.LR_SEED ?? '1')
        const list = noise ? (JSON.parse(noise) as number[]) : null
        const score = list
          ? String(list[(seed - 1) % list.length])
          : (/SCORE = ([\d.]+)/.exec(text)?.[1] ?? '0')
        fs.writeFileSync(path.join(source(run, '/out'), 'pred.txt'), score)
      } else if (run.script === '/work/eval.py') {
        const score = Number(fs.readFileSync(path.join(source(run, '/predictions'), 'pred.txt')))
        // The held-out part is harder, as it is in life.
        const measured = run.env.LR_SPLIT === 'test' ? score - 0.25 : score
        fs.writeFileSync(
          path.join(source(run, '/metrics'), 'metrics.json'),
          JSON.stringify({ score: measured }),
        )
      }
      return { code: 0, stdout: '', stderr: '', timedOut: false }
    },
    cleanupJob: async () => {},
  }
  return { sandbox, runs }
}

/** A setup folder as a researcher would pick it. */
function setupFolder(evalScript = 'print("eval")\n') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-exp-folder-'))
  dirs.push(dir)
  fs.writeFileSync(path.join(dir, 'method.py'), 'SCORE = 0.5\n')
  fs.writeFileSync(path.join(dir, 'eval.py'), evalScript)
  fs.writeFileSync(path.join(dir, 'requirements.txt'), 'numpy==2.3.5\n')
  fs.mkdirSync(path.join(dir, 'data', 'public'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'data', 'private'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'data', 'public', 'train.csv'), 'x\n1\n')
  fs.writeFileSync(path.join(dir, 'data', 'private', 'labels.csv'), 'y\n1\n')
  return dir
}

const noisy = (scores: number[], rationale: string) =>
  JSON.stringify({ rationale, method: `NOISE = ${JSON.stringify(scores)}\n` })

const proposal = (score: number | 'CRASH', rationale: string) =>
  JSON.stringify({ rationale, method: score === 'CRASH' ? 'CRASH\n' : `SCORE = ${score}\n` })

function start(fakeScript: string[]) {
  const fake = fakeSandbox()
  const deps = { sandbox: () => fake.sandbox }
  const env = setup({
    module: {
      ...experimentsModule,
      jobs: [createStartJob(deps), createExperimentJob(deps)],
    },
    fakeScript,
  })
  return { ...env, ...fake }
}

/** Approves the pending setup with two method changes and returns the stored proposal. */
async function approveWithTwoRuns(runner: ReturnType<typeof setup>['runner']) {
  await runner.tick()
  const [approval] = runner.listApprovals('pending')
  expect(approval).toMatchObject({ key: 'setup', kind: 'experiment_setup' })
  const original = approval?.payload as SetupProposal
  runner.respond(approval?.id ?? '', {
    decision: 'edited',
    value: { ...original, limits: { ...original.limits, runs: 2 } },
  })
  await runner.tick()
  return original
}

describe('experiments.start from a folder', () => {
  it('locks the setup, runs the baseline, then keeps only changes that do better', async () => {
    const folder = setupFolder()
    const { runner, project, runs } = start([
      proposal(0.7, 'better'),
      proposal(0.6, 'worse than 0.7'),
    ])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: folder })
    const original = await approveWithTwoRuns(runner)
    expect(original.data.files.map((f) => f.path)).toEqual([
      'data/private/labels.csv',
      'data/public/train.csv',
    ])
    expect(original.requirements).toEqual(['numpy==2.3.5'])

    const job = runner.list().find((j) => j.type === 'experiments.start')
    expect(job?.error ?? null).toBeNull()
    expect(job?.status).toBe('succeeded')

    const rows = project.sqlite
      .prepare('select seq, status, score, kept from exp_runs order by seq')
      .all()
    expect(rows).toEqual([
      { seq: 0, status: 'succeeded', score: 0.5, kept: 1 },
      { seq: 1, status: 'succeeded', score: 0.7, kept: 1 },
      { seq: 2, status: 'succeeded', score: 0.6, kept: 0 },
    ])
    const setupRow = project.sqlite
      .prepare('select status, dataset_hash, eval_script_hash from exp_setups')
      .get() as Record<string, string>
    expect(setupRow.status).toBe('ready')
    expect(setupRow.dataset_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(setupRow.eval_script_hash).toMatch(/^[0-9a-f]{64}$/)

    // The method never sees eval.py or the private data; eval.py never sees the method.
    for (const run of runs) {
      const targets = run.mounts.map((m) => m.target)
      if (run.script === '/work/method.py') {
        expect(targets).not.toContain('/work/eval.py')
        expect(run.mounts.find((m) => m.target === '/data')?.source).toMatch(/[/\\]public$/)
        expect(run.mounts.find((m) => m.target === '/data')?.readonly).toBe(true)
        expect(run.network).toBe(false)
      } else {
        expect(targets).not.toContain('/work/method.py')
        expect(run.network).toBe(false)
      }
    }
  })

  it('measures every method on several seeds and keeps only what beats the noise', async () => {
    // The baseline scores 0.5 every time. The change averages a little above it, but swings wider
    // than the gap: exactly the shape of the breast-cancer run that once counted as an improvement.
    const { runner, project, queries } = start([
      noisy([0.52, 0.48, 0.55, 0.45, 0.51], 'looks better, is noise'),
      noisy([0.7, 0.71, 0.69, 0.7, 0.71], 'really better'),
    ])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    await approveWithTwoRuns(runner)

    const rows = project.sqlite
      .prepare('select seq, score, kept, samples, verdict from exp_runs order by seq')
      .all() as { seq: number; score: number; kept: number; samples: string; verdict: string }[]
    // Each run is measured on every seed, and the stored score is their mean.
    expect(JSON.parse(rows[0]?.samples ?? '{}').score).toEqual([0.5, 0.5, 0.5, 0.5, 0.5])
    expect(JSON.parse(rows[1]?.samples ?? '{}').score).toHaveLength(5)
    expect(rows[1]?.score).toBeCloseTo(0.502, 6)

    expect(rows[1]?.kept).toBe(0)
    expect(rows[1]?.verdict).toContain('spread between seeds')
    expect(rows[2]?.kept).toBe(1)
    expect(rows[2]?.verdict).toMatch(/holds up over 5 seeds/)

    // The screen gets each score with its spread, and the reason it was kept or not.
    const setupId = (project.sqlite.prepare('select id from exp_setups').get() as { id: string }).id
    const listed = (await queries.call('experiments', 'runs.list', { setupId })) as RunSummary[]
    expect(listed[0]?.scoreText).toBe('0.5 ± 0 (5 seeds, 95% interval 0.5 to 0.5)')
    expect(listed[1]?.scoreText).toMatch(/^0\.502 ± 0\.0\d+ \(5 seeds/)
    expect(listed[1]?.verdict).toContain('spread between seeds')
  })

  it('does not trust zero spread from a method that fixes its own seed', async () => {
    // Same score on every seed because the seed is hard-coded, not because nothing is random.
    const fixedSeed = JSON.stringify({
      rationale: 'fixed seed',
      method: 'import random\nrandom.seed(42)\nSCORE = 0.51\n',
    })
    const honest = JSON.stringify({
      rationale: 'no randomness at all',
      method: 'SCORE = 0.6\n',
    })
    const { runner, project } = start([fixedSeed, honest])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    await approveWithTwoRuns(runner)
    const rows = project.sqlite
      .prepare('select seq, kept, verdict from exp_runs order by seq')
      .all() as { seq: number; kept: number; verdict: string }[]
    expect(rows[1]?.kept).toBe(0)
    expect(rows[1]?.verdict).toContain('LR_SEED')
    // A method with no randomness may give the same score every time: that is a real difference.
    expect(rows[2]?.kept).toBe(1)
  })

  it('logs a crashing change as failed and carries on', async () => {
    const { runner, project } = start([proposal('CRASH', 'crash'), proposal(0.9, 'best')])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    await approveWithTwoRuns(runner)
    const rows = project.sqlite
      .prepare('select seq, status, error, kept from exp_runs order by seq')
      .all() as { seq: number; status: string; error: string | null; kept: number }[]
    expect(rows.map((r) => [r.seq, r.status, r.kept])).toEqual([
      [0, 'succeeded', 1],
      [1, 'failed', 0],
      [2, 'succeeded', 1],
    ])
    expect(rows[1]?.error).toMatch(/method\.py failed on seed 1\. It exited with code 1\./)
  })

  it('ends the job, keeping the runs, when the agent cannot propose another change', async () => {
    const { runner, project } = start([proposal(0.7, 'better'), 'not an answer', 'still not'])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    await approveWithTwoRuns(runner)
    const job = runner.list().find((j) => j.type === 'experiments.start')
    expect(job?.status).toBe('succeeded')
    const rows = project.sqlite.prepare('select seq, score from exp_runs order by seq').all()
    expect(rows).toEqual([
      { seq: 0, score: 0.5 },
      { seq: 1, score: 0.7 },
    ])
  })

  it('stores nothing to run when the researcher rejects the setup', async () => {
    const { runner, project } = start([])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    runner.respond(approval?.id ?? '', { decision: 'rejected', reason: 'wrong metric' })
    await runner.tick()
    expect(runner.list()[0]?.status).toBe('succeeded')
    expect(project.sqlite.prepare('select status, error from exp_setups').get()).toEqual({
      status: 'rejected',
      error: 'wrong metric',
    })
    expect(project.sqlite.prepare('select count(*) c from exp_runs').get()).toEqual({ c: 0 })
  })

  it('refuses an edit that changes the data', async () => {
    const { runner } = start([])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    const original = approval?.payload as SetupProposal
    runner.respond(approval?.id ?? '', {
      decision: 'edited',
      value: { ...original, data: { files: [], totalBytes: 0 } },
    })
    await runner.tick()
    expect(runner.list()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/data cannot be edited/),
    })
  })
})

describe('experiments.experiment', () => {
  it('reuses the locked setup and fails when eval.py changed since it was locked', async () => {
    const { runner, project } = start([proposal(0.7, 'a'), proposal(0.8, 'b')])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    await approveWithTwoRuns(runner)
    const { id } = project.sqlite.prepare('select id from exp_setups').get() as { id: string }
    fs.appendFileSync(path.join(project.dir, 'experiments', id, 'locked', 'eval.py'), '# edit\n')

    runner.enqueue('experiments', 'experiments.experiment', { gapId })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'experiments.experiment')).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/Locked files changed .*eval\.py/),
    })
    expect(project.sqlite.prepare('select status from exp_setups').get()).toEqual({
      status: 'failed',
    })
  })
})

const HOLDOUT_EVAL = 'split = os.environ["LR_SPLIT"]\n'
const metricsOf = (project: ReturnType<typeof setup>['project']) =>
  (
    project.sqlite.prepare('select metrics from exp_runs order by seq').all() as {
      metrics: string
    }[]
  ).map((row) => JSON.parse(row.metrics))

describe('the held-out test', () => {
  it('scores the baseline and the best run once, after every change was chosen', async () => {
    const { runner, project, runs } = start([proposal(0.75, 'better'), proposal(0.5, 'worse')])
    runner.enqueue('experiments', 'experiments.start', {
      gapId,
      sourceDir: setupFolder(HOLDOUT_EVAL),
    })
    const original = await approveWithTwoRuns(runner)
    expect(original.notes).not.toMatch(/held-out/)
    expect(metricsOf(project)).toEqual([
      { score: 0.5, test_score: 0.25 },
      { score: 0.75, test_score: 0.5 },
      { score: 0.5 },
    ])
    // Choosing a method never looked at the test split, and the method did not run again for it:
    // the test scores the predictions each seed already wrote. Three runs on five seeds each.
    const evals = runs.filter((r) => r.script === '/work/eval.py')
    expect(evals.filter((r) => r.env.LR_SPLIT === 'validation')).toHaveLength(15)
    expect(evals.filter((r) => r.env.LR_SPLIT === 'test')).toHaveLength(10)
    expect(evals.every((r) => Number(r.env.LR_SEED) >= 1)).toBe(true)
    expect(runs.filter((r) => r.script === '/work/method.py')).toHaveLength(15)
  })

  it('is not made up for an eval.py that has no test split, and the approval says so', async () => {
    const { runner, project } = start([proposal(0.75, 'better'), proposal(0.5, 'worse')])
    runner.enqueue('experiments', 'experiments.start', { gapId, sourceDir: setupFolder() })
    const original = await approveWithTwoRuns(runner)
    expect(original.notes).toMatch(/no held-out test/)
    expect(metricsOf(project)[1]).toEqual({ score: 0.75 })
  })
})

describe('a gap that no small experiment can test', () => {
  it('ends with the agent’s reason, and asks the model only once', async () => {
    const declined = JSON.stringify({ cannot: 'It needs access to a quantum computer.' })
    const { runner, project } = start([declined])
    runner.enqueue('experiments', 'experiments.start', { gapId })
    await runner.tick()
    const job = runner.list().find((j) => j.type === 'experiments.start')
    expect(job).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/No experiment was set up.*needs access to a quantum computer/),
    })
    expect(runner.listApprovals('pending')).toHaveLength(0)
    expect(project.sqlite.prepare('select count(*) c from exp_setups').get()).toEqual({ c: 0 })
    expect(
      project.sqlite
        .prepare("select count(*) c from core_audit where action = 'experiment.declined'")
        .get(),
    ).toEqual({ c: 1 })
  })
})
