import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fixtures } from '@libre/contracts/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createExperimentJob, createStartJob } from '../src/jobs/experiment'
import type { SetupProposal } from '../src/protocol'
import { createDockerSandbox } from '../src/sandbox'
import { experimentsModule } from '../src/worker'
import { setup } from './setup'

// Opt-in: LR_DOCKER_REAL=1 pnpm test packages/feature-experiments/test/docker.real.test.ts
// Needs Docker and the internet (the image build and uv's Python download). Takes minutes.

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

// The method writes 0.5 when it cannot reach the internet, and -1 when it can.
const METHOD = `import os, socket
try:
    socket.create_connection(('1.1.1.1', 53), timeout=3)
    score = -1
except OSError:
    score = SCORE + 0.01 * int(os.environ['LR_SEED'])
assert not os.path.exists('/data/private'), 'the method sees private data'
open(os.path.join(os.environ['LR_OUTPUT'], 'pred.txt'), 'w').write(str(score))
`
const EVAL = `import json, os
score = float(open(os.path.join(os.environ['LR_PREDICTIONS'], 'pred.txt')).read())
assert open('/data/private/labels.csv').read() == 'y\\n'
if os.environ['LR_SPLIT'] == 'test':
    score -= 0.25
json.dump({'score': score}, open(os.environ['LR_METRICS'], 'w'))
`

describe.runIf(process.env.LR_DOCKER_REAL === '1')('experiments in real Docker', () => {
  it('runs the baseline and one change, sandboxed, through the job runner', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-exp-real-'))
    dirs.push(folder)
    fs.writeFileSync(path.join(folder, 'method.py'), METHOD.replace('SCORE', '0.5'))
    fs.writeFileSync(path.join(folder, 'eval.py'), EVAL)
    fs.mkdirSync(path.join(folder, 'data', 'public'), { recursive: true })
    fs.mkdirSync(path.join(folder, 'data', 'private'), { recursive: true })
    fs.writeFileSync(path.join(folder, 'data', 'public', 'x.csv'), 'x\n')
    fs.writeFileSync(path.join(folder, 'data', 'private', 'labels.csv'), 'y\n')

    const deps = { sandbox: () => createDockerSandbox() }
    const { runner, project } = setup({
      module: { ...experimentsModule, jobs: [createStartJob(deps), createExperimentJob(deps)] },
      fakeScript: [
        JSON.stringify({ rationale: 'higher', method: METHOD.replace('SCORE', '0.75') }),
      ],
    })
    runner.enqueue('experiments', 'experiments.start', {
      gapId: fixtures.gaps[0].id,
      sourceDir: folder,
    })
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    const original = approval?.payload as SetupProposal
    runner.respond(approval?.id ?? '', {
      decision: 'edited',
      value: { ...original, limits: { ...original.limits, runs: 1, repeats: 3, minutesPerRun: 5 } },
    })
    await runner.tick()

    const job = runner.list()[0]
    expect(job?.error ?? null).toBeNull()
    expect(job?.status).toBe('succeeded')
    const rows = project.sqlite
      .prepare('select seq, status, kept, samples, python_version from exp_runs order by seq')
      .all() as { python_version: string; samples: string }[]
    expect(rows).toMatchObject([
      { seq: 0, status: 'succeeded', kept: 1 },
      { seq: 1, status: 'succeeded', kept: 1 },
    ])
    // Each seed ran on its own: three different scores, and three on the held-out data.
    const samples = JSON.parse(rows[1]?.samples ?? '{}') as Record<string, number[]>
    expect(new Set(samples.score).size).toBe(3)
    expect(samples.test_score).toHaveLength(3)
    for (const [i, s] of (samples.score ?? []).entries()) {
      expect(s).toBeGreaterThan(0.75)
      expect(samples.test_score?.[i]).toBeCloseTo(s - 0.25, 6)
    }
    expect(rows[0]?.python_version).toMatch(/^3\.\d+\.\d+$/)
  }, 900_000)
  it('tries a draft without internet, has a crash repaired, then compares two conditions', async () => {
    const compared = `import json, os, socket
import numpy as np
try:
    socket.create_connection(('1.1.1.1', 53), timeout=3)
    raise SystemExit('the method can reach the internet')
except OSError:
    pass
lr = json.loads(os.environ['LR_SETTING'])['lr']
rng = np.random.default_rng(int(os.environ['LR_SEED']))
gain = 1.0 if os.environ['LR_CONDITION'] == 'momentum' else 0.0
score = gain - abs(lr - 0.1) + 0.01 * rng.standard_normal()
open(os.path.join(os.environ['LR_OUTPUT'], 'pred.txt'), 'w').write(str(score))
`
    const evaluate = `import json, os
score = float(open(os.path.join(os.environ['LR_PREDICTIONS'], 'pred.txt')).read())
json.dump({'score': score, 'finished': 1, 'split': 1 if os.environ['LR_SPLIT'] == 'test' else 0}, open(os.environ['LR_METRICS'], 'w'))
`
    const draft = (method: string) =>
      JSON.stringify({
        design: 'compare',
        question: 'Does momentum help?',
        conditions: ['plain', 'momentum'].map((name) => ({
          name,
          settings: [{ lr: 0.1 }, { lr: 0.5 }],
        })),
        sanity: { metric: 'finished', op: '>=', value: 1 },
        metric: 'score',
        goal: 'maximize',
        requirements: ['numpy==2.3.5'],
        method,
        eval: evaluate,
        fit: 'a test',
      })
    const deps = { sandbox: () => createDockerSandbox() }
    const { runner, project } = setup({
      module: { ...experimentsModule, jobs: [createStartJob(deps)] },
      fakeScript: [draft(compared.replace('import numpy as np', '')), draft(compared)],
    })
    runner.enqueue('experiments', 'experiments.start', { gapId: fixtures.gaps[0].id })
    await runner.tick()
    expect(runner.list()[0]?.error ?? null).toBeNull()
    const [approval] = runner.listApprovals('pending')
    const original = approval?.payload as SetupProposal
    expect(original.trial).toMatchObject({ ok: true })
    const failed = project.sqlite
      .prepare("select detail from core_audit where action = 'experiment.trial.failed'")
      .all() as { detail: string }[]
    expect(failed).toHaveLength(1)
    expect(failed[0]?.detail).toContain("name 'np' is not defined")

    runner.respond(approval?.id ?? '', {
      decision: 'edited',
      value: { ...original, limits: { ...original.limits, repeats: 3 } },
    })
    await runner.tick()
    expect(runner.list()[0]?.error ?? null).toBeNull()
    const results = project.sqlite
      .prepare("select condition, verdict from exp_runs where purpose = 'result' order by seq")
      .all() as { condition: string; verdict: string }[]
    expect(results.map((r) => r.condition)).toEqual(['plain (lr=0.1)', 'momentum (lr=0.1)'])
    expect(results[1]?.verdict).toMatch(
      /Against “plain \(lr=0\.1\)”: the difference of (1|0\.9).* holds up/,
    )
  }, 900_000)
})
