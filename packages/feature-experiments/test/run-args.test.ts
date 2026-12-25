import { describe, expect, it } from 'vitest'
import { runArgs } from '../src/docker/sandbox'

const args = (env: Record<string, string>, cpus = 2) =>
  runArgs({
    name: 'lr-method-1',
    jobId: 'job_1',
    network: false,
    memoryGb: 4,
    cpus,
    user: null,
    mounts: [],
    env,
    command: ['python', '/work/method.py'],
  })

describe('runArgs', () => {
  // Math libraries start one thread per core of the computer, not of the container. Twelve threads
  // on two CPUs made numpy several times slower.
  it('gives math libraries as many threads as the container has CPUs', () => {
    expect(args({})).toEqual(
      expect.arrayContaining(['OMP_NUM_THREADS=2', 'OPENBLAS_NUM_THREADS=2']),
    )
    expect(args({}, 0.5)).toContain('OMP_NUM_THREADS=1')
    expect(args({ OMP_NUM_THREADS: '1' }).filter((a) => a.startsWith('OMP_'))).toEqual([
      'OMP_NUM_THREADS=1',
    ])
  })
})
