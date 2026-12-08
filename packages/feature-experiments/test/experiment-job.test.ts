import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fixtures } from '@libre/contracts/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createExperimentJob, createStartJob } from '../src/jobs/experiment'
import type { SetupProposal } from '../src/protocol'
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
        const score = /SCORE = ([\d.]+)/.exec(text)?.[1] ?? '0'
        fs.writeFileSync(path.join(source(run, '/out'), 'pred.txt'), score)
      } else if (run.script === '/work/eval.py') {
        const score = Number(fs.readFileSync(path.join(source(run, '/predictions'), 'pred.txt')))
        fs.writeFileSync(
          path.join(source(run, '/metrics'), 'metrics.json'),
          JSON.stringify({ score }),
        )
      }
      return { code: 0, stdout: '', stderr: '', timedOut: false }
    },
    cleanupJob: async () => {},
  }
  return { sandbox, runs }
}

/** A setup folder as a researcher would pick it. */
function setupFolder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-exp-folder-'))
  dirs.push(dir)
  fs.writeFileSync(path.join(dir, 'method.py'), 'SCORE = 0.5\n')
  fs.writeFileSync(path.join(dir, 'eval.py'), 'print("eval")\n')
  fs.writeFileSync(path.join(dir, 'requirements.txt'), 'numpy==2.3.5\n')
  fs.mkdirSync(path.join(dir, 'data', 'public'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'data', 'private'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'data', 'public', 'train.csv'), 'x\n1\n')
  fs.writeFileSync(path.join(dir, 'data', 'private', 'labels.csv'), 'y\n1\n')
  return dir
}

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
    expect(rows[1]?.error).toMatch(/method\.py failed\. It exited with code 1\./)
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
