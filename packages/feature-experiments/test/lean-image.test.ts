import { describe, expect, it } from 'vitest'
import type { Docker } from '../src/docker/cli'
import type { ExecResult } from '../src/docker/exec'
import { EXPERIMENT_IMAGE, ensureImage, LEAN_IMAGE } from '../src/docker/image'
import { runArgs } from '../src/docker/sandbox'
import { LEAN_VERSION, MATHLIB_VERSION } from '../src/proofs/versions'

const ok: ExecResult = { code: 0, stdout: '', stderr: '', timedOut: false }
const missing: ExecResult = { code: 1, stdout: '', stderr: 'No such image', timedOut: false }

function fakeDocker(answers: (args: string[]) => ExecResult) {
  const calls: { args: string[]; stdin?: string }[] = []
  const docker = {
    run: async (args: string[], opts?: { stdin?: string }) => {
      calls.push({ args, stdin: opts?.stdin })
      return answers(args)
    },
  } as unknown as Docker
  return { docker, calls }
}

describe('the Lean image', () => {
  it('has a name and a Dockerfile of its own, pinned to one Lean and one Mathlib', () => {
    expect(LEAN_IMAGE.ref).toMatch(/^ghcr\.io\/logizel\/libreresearcher-lean:\d+\.\d+\.\d+$/)
    expect(LEAN_IMAGE.ref).not.toBe(EXPERIMENT_IMAGE.ref)
    expect(LEAN_IMAGE.dockerfile).toContain(`leanprover/lean4:v${LEAN_VERSION}`)
    expect(LEAN_IMAGE.dockerfile).toContain(`commit of its ${MATHLIB_VERSION} tag`)
    expect(LEAN_IMAGE.dockerfile).toMatch(/rev = "[0-9a-f]{40}"/)
  })

  it('is pulled, or built from its own Dockerfile when the pull fails', async () => {
    const { docker, calls } = fakeDocker((args) => (args[0] === 'build' ? ok : missing))
    expect(await ensureImage(docker, {}, LEAN_IMAGE)).toBe('built')
    expect(calls.map((c) => c.args.slice(0, 2))).toEqual([
      ['image', 'inspect'],
      ['pull', LEAN_IMAGE.ref],
      ['build', '--tag'],
    ])
    expect(calls[2]?.args).toContain(LEAN_IMAGE.ref)
    expect(calls[2]?.stdin).toBe(LEAN_IMAGE.dockerfile)
  })

  it('runs a proof step in the Lean image, with the same lockdown as an experiment', () => {
    const args = runArgs({
      name: 'lr-proof-1',
      jobId: 'job_1',
      network: false,
      memoryGb: 8,
      cpus: 2,
      user: null,
      mounts: [],
      env: {},
      image: LEAN_IMAGE.ref,
      command: ['/bin/sh', '/check/check.sh', 'proof'],
    })
    expect(args.slice(-4)).toEqual([LEAN_IMAGE.ref, '/bin/sh', '/check/check.sh', 'proof'])
    expect(args).toEqual(expect.arrayContaining(['--network', 'none', '--read-only']))
    expect(args).toEqual(expect.arrayContaining(['--cap-drop', 'ALL']))
  })
})
