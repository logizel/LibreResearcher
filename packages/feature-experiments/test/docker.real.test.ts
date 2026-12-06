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
    score = SCORE
assert not os.path.exists('/data/private'), 'the method sees private data'
open(os.path.join(os.environ['LR_OUTPUT'], 'pred.txt'), 'w').write(str(score))
`
const EVAL = `import json, os
score = float(open(os.path.join(os.environ['LR_PREDICTIONS'], 'pred.txt')).read())
assert open('/data/private/labels.csv').read() == 'y\\n'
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
      value: { ...original, limits: { ...original.limits, runs: 1, minutesPerRun: 5 } },
    })
    await runner.tick()

    const job = runner.list()[0]
    expect(job?.error ?? null).toBeNull()
    expect(job?.status).toBe('succeeded')
    const rows = project.sqlite
      .prepare('select seq, status, score, kept, python_version from exp_runs order by seq')
      .all() as { python_version: string }[]
    expect(rows).toMatchObject([
      { seq: 0, status: 'succeeded', score: 0.5, kept: 1 },
      { seq: 1, status: 'succeeded', score: 0.75, kept: 1 },
    ])
    expect(rows[0]?.python_version).toMatch(/^3\.\d+\.\d+$/)
  }, 900_000)
})
