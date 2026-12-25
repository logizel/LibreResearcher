import fs from 'node:fs'
import path from 'node:path'
import type { AgentId } from '@libre/contracts'
import { listAudit } from '@libre/core'
import { describe, expect, it } from 'vitest'
import type { ExecResult } from '../src/docker/exec'
import { createProveJob } from '../src/jobs/prove'
import type { LeanRun, Sandbox } from '../src/sandbox'
import { experimentsModule } from '../src/worker'
import { setup } from './setup'

const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '', timedOut: false })
const failed = (stdout: string, code = 1): ExecResult => ({
  code,
  stdout,
  stderr: '',
  timedOut: false,
})

/**
 * Lean, played by a script: a proof compiles when it says `simp` or `rfl`, and the check then says
 * what `verdict` says. Every step is recorded with its mounts.
 */
function fakeLean(
  verdict = 'LRCHECK {"ok":true,"axioms":["propext"],"constants":1}',
  /** Docker's own failure for a step, the first time it runs. */
  breaks: Partial<Record<LeanRun['step'], ExecResult>> = {},
) {
  const steps: LeanRun[] = []
  const source = (run: LeanRun, target: string) =>
    run.mounts.find((m) => m.target === target)?.source ?? ''
  const sandbox: Sandbox = {
    status: async () => ({
      state: 'ready',
      platform: 'linux',
      detail: null,
      serverVersion: '28.0.0',
      distro: null,
    }),
    ensureImage: async () => {},
    ensureEnv: async () => {
      throw new Error('not used')
    },
    runScript: async () => {
      throw new Error('not used')
    },
    ensureLeanImage: async () => {},
    async runLean(run) {
      steps.push(run)
      const broken = breaks[run.step]
      delete breaks[run.step]
      if (broken) return broken
      if (run.step === 'statement') {
        const text = fs.readFileSync(path.join(source(run, '/src'), 'LrStatement.lean'), 'utf8')
        if (text.includes('BROKEN')) {
          return failed("LrStatement.lean:3:24: error: unknown identifier 'BROKEN'")
        }
        fs.writeFileSync(path.join(source(run, '/stmt'), 'LrStatement.olean'), 'olean')
        return ok()
      }
      if (run.step === 'proof') {
        const text = fs.readFileSync(path.join(source(run, '/src'), 'LrProof.lean'), 'utf8')
        if (!/:= by (simp|rfl)\n$/.test(text)) {
          return failed('LrProof.lean:3:40: error: unsolved goals\nn : ℕ\n⊢ n + 0 = n')
        }
        fs.writeFileSync(path.join(source(run, '/proof'), 'LrProof.olean'), 'olean')
        return ok()
      }
      return verdict.includes('"ok":true') ? ok(`${verdict}\n`) : failed(`${verdict}\n`)
    },
    cleanupJob: async () => {},
  }
  return { sandbox, steps }
}

const STATEMENT = 'theorem add_zero_right (n : ℕ) : n + 0 = n'

function start(
  opts: {
    answers?: string[]
    verdict?: string
    unassigned?: AgentId
    breaks?: Parameters<typeof fakeLean>[1]
    /** What the prover writes when it must turn a sentence into Lean. */
    statements?: string[]
    /** What a model says a Lean statement means, or an error. */
    readBack?: string | Error
  } = {},
) {
  const lean = fakeLean(opts.verdict, opts.breaks)
  const prompts: string[] = []
  const answers = [...(opts.answers ?? [])]
  const statements = [...(opts.statements ?? [])]
  const formalPrompts: string[] = []
  const readPrompts: string[] = []
  const job = createProveJob({
    sandbox: () => lean.sandbox,
    propose: async (_model, prompt) => {
      prompts.push(prompt)
      const proof = answers.shift()
      if (proof === undefined) throw new Error('The prover has nothing more to say.')
      return { proof }
    },
    formalize: async (_model, prompt) => {
      formalPrompts.push(prompt)
      const statement = statements.shift()
      if (statement === undefined) throw new Error('Nothing more to write.')
      return statement
    },
    readBack: async (_model, prompt) => {
      readPrompts.push(prompt)
      if (opts.readBack instanceof Error) throw opts.readBack
      return opts.readBack ?? 'It says something.'
    },
  })
  const env = setup({
    module: { ...experimentsModule, jobs: [job] },
    fakeScript: ['unused'],
    unassigned: opts.unassigned,
  })
  return { ...env, ...lean, prompts, formalPrompts, readPrompts }
}

async function approve(runner: ReturnType<typeof setup>['runner'], edit?: string) {
  await runner.tick()
  const [approval] = runner.listApprovals('pending')
  expect(approval).toMatchObject({ key: 'statement', kind: 'theorem' })
  runner.respond(
    approval?.id ?? '',
    edit === undefined
      ? { decision: 'approved' }
      : { decision: 'edited', value: { ...(approval?.payload as object), statement: edit } },
  )
  await runner.tick()
  return approval?.payload as { statement: string; theorem: string }
}

const proofRow = (env: ReturnType<typeof start>) =>
  env.project.sqlite.prepare('select * from exp_proofs').get() as Record<string, unknown>
const attempts = (env: ReturnType<typeof start>) =>
  env.project.sqlite
    .prepare('select seq, proof, verified, reason, errors from exp_proof_attempts order by seq')
    .all() as { seq: number; proof: string; verified: number; reason: string; errors: string }[]

describe('experiments.prove', () => {
  it('checks the researcher’s own proof with Lean, without asking a model', async () => {
    const env = start()
    env.runner.enqueue('experiments', 'experiments.prove', {
      statement: STATEMENT,
      proof: 'by simp',
      claim: 'Adding zero changes nothing.',
    })
    const payload = await approve(env.runner)
    expect(payload).toMatchObject({ statement: STATEMENT, theorem: 'add_zero_right' })

    const row = proofRow(env)
    expect(row).toMatchObject({
      status: 'verified',
      proof: 'by simp',
      theorem: 'add_zero_right',
      claim: 'Adding zero changes nothing.',
      attempts: 1,
    })
    expect(JSON.parse(row.axioms as string)).toEqual(['propext'])
    expect(row.statement_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(env.prompts).toEqual([])
    const actions = listAudit(env.project.db).map((a) => a.action)
    expect(actions).toEqual(expect.arrayContaining(['proof.attempt', 'proof.verified']))
  })

  it('asks the prover again with Lean’s own errors until the kernel accepts a proof', async () => {
    const env = start({ answers: ['by\n  omega_typo', 'by simp'] })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: STATEMENT })
    await approve(env.runner)

    expect(attempts(env).map((a) => [a.seq, a.verified])).toEqual([
      [1, 0],
      [2, 1],
    ])
    expect(attempts(env)[0]?.errors).toContain('unsolved goals')
    // The second prompt shows the first attempt and exactly what Lean said about it.
    expect(env.prompts[1]).toContain('omega_typo')
    expect(env.prompts[1]).toContain('⊢ n + 0 = n')
    expect(proofRow(env)).toMatchObject({ status: 'verified', proof: 'by simp', attempts: 2 })
  })

  it('refuses a proof with sorry before Lean runs, and tells the prover why', async () => {
    const env = start({ answers: ['by sorry', 'by simp'] })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: STATEMENT })
    await approve(env.runner)
    expect(attempts(env)[0]).toMatchObject({
      verified: 0,
      reason: expect.stringContaining('sorry'),
    })
    expect(env.steps.filter((s) => s.step === 'proof')).toHaveLength(1)
    expect(env.prompts[1]).toContain('sorry')
    expect(proofRow(env).status).toBe('verified')
  })

  it('trusts only the check: a proof that compiles but that the kernel refuses is not verified', async () => {
    const env = start({
      answers: ['by simp'],
      verdict:
        'LRCHECK {"ok":false,"reason":"the proof rests on axioms beyond the standard three: [Lean.ofReduceBool]","axioms":["Lean.ofReduceBool"]}',
    })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: STATEMENT, attempts: 1 })
    await approve(env.runner)
    expect(attempts(env)[0]).toMatchObject({
      verified: 0,
      reason: expect.stringContaining('ofReduceBool'),
    })
    expect(proofRow(env)).toMatchObject({ status: 'unproven', proof: null })
  })

  it('uses the experiment agent’s model in a project set up before the prover existed', async () => {
    const env = start({ answers: ['by simp'], unassigned: 'prover' })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: STATEMENT })
    await approve(env.runner)
    expect(proofRow(env).status).toBe('verified')
  })

  it('ends unproven, plainly, when no attempt is accepted', async () => {
    const env = start({ answers: ['by omega_a', 'by omega_b', 'by omega_c'] })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: STATEMENT, attempts: 3 })
    await approve(env.runner)
    const job = env.runner.list().find((j) => j.type === 'experiments.prove')
    // Not finding a proof is a result, not a crash.
    expect(job?.status).toBe('succeeded')
    expect(proofRow(env)).toMatchObject({
      status: 'unproven',
      attempts: 3,
      reason: expect.stringMatching(/No attempt was accepted by Lean's kernel in 3 tries/),
    })
  })

  it('stops at a statement that does not compile, before asking any model', async () => {
    const env = start({ answers: ['by simp'] })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: 'theorem t : BROKEN = 1' })
    await approve(env.runner)
    const job = env.runner.list().find((j) => j.type === 'experiments.prove')
    expect(job?.status).toBe('failed')
    expect(job?.error).toMatch(/statement does not compile/)
    expect(job?.error).toContain("unknown identifier 'BROKEN'")
    expect(proofRow(env).status).toBe('invalid')
    expect(env.prompts).toEqual([])
  })

  it('proves the statement as the researcher approved it, edits included', async () => {
    const env = start({ answers: [] })
    env.runner.enqueue('experiments', 'experiments.prove', {
      statement: 'theorem t : 1 + 1 = 3',
      proof: 'by rfl',
    })
    await approve(env.runner, 'theorem t : 1 + 1 = 2')
    expect(proofRow(env)).toMatchObject({ statement: 'theorem t : 1 + 1 = 2', status: 'verified' })
    const files = env.steps
      .find((s) => s.step === 'statement')
      ?.mounts.find((m) => m.target === '/src')
    const written = fs.readFileSync(path.join(files?.source ?? '', 'LrStatement.lean'), 'utf8')
    expect(written).toContain('theorem t : 1 + 1 = 2 := by')
  })

  it('gives each step its own container, where a proof can write only its own output', async () => {
    const env = start()
    env.runner.enqueue('experiments', 'experiments.prove', {
      statement: STATEMENT,
      proof: 'by simp',
    })
    await approve(env.runner)
    const writable = (step: string) =>
      env.steps
        .filter((s) => s.step === step)
        .flatMap((s) => s.mounts.filter((m) => !m.readonly).map((m) => m.target))
    expect(writable('statement')).toEqual(['/stmt'])
    expect(writable('proof')).toEqual(['/proof'])
    expect(writable('check')).toEqual([])
    // The proof never sees the compiled statement, and the check reads the trusted program.
    const proofStep = env.steps.find((s) => s.step === 'proof')
    expect(proofStep?.mounts.map((m) => m.target)).not.toContain('/stmt')
    const check = env.steps.find((s) => s.step === 'check')
    expect(check?.env.LR_THEOREM).toBe('add_zero_right')
    const checker = check?.mounts.find((m) => m.target === '/check')?.source ?? ''
    expect(fs.readFileSync(path.join(checker, 'Check.lean'), 'utf8')).toContain('allowedAxioms')
  })
})

describe('the proof queries', () => {
  it('list every proof with its sentence, and the attempts behind one', async () => {
    const env = start({ answers: ['by omega', 'by simp'] })
    env.runner.enqueue('experiments', 'experiments.prove', {
      statement: STATEMENT,
      claim: 'Adding zero changes nothing.',
    })
    await approve(env.runner)
    const list = (await env.queries.call('experiments', 'proofs.list', {})) as { id: string }[]
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      theorem: 'add_zero_right',
      status: 'verified',
      claim: 'Adding zero changes nothing.',
      attempts: 2,
    })
    const tries = await env.queries.call('experiments', 'proof.attempts', { proofId: list[0]?.id })
    expect(tries).toMatchObject([
      { seq: 1, proof: 'by omega', verified: false },
      { seq: 2, proof: 'by simp', verified: true },
    ])
  })
})

describe('a statement written from a sentence', () => {
  const CLAIM = 'Adding zero to a natural number changes nothing.'
  const ask = async (env: ReturnType<typeof start>) => {
    env.runner.enqueue('experiments', 'experiments.prove', { claim: CLAIM })
    await env.runner.tick()
    return env.runner.listApprovals('pending')[0]?.payload as Record<string, unknown> | undefined
  }

  it('is compiled first, and shown with what an independent reader says it means', async () => {
    const env = start({
      statements: [`${STATEMENT} := by sorry`],
      readBack: 'For every natural number n, n plus 0 equals n.',
      answers: ['by simp'],
    })
    const payload = await ask(env)
    expect(payload).toMatchObject({
      statement: STATEMENT,
      claim: CLAIM,
      readBack: 'For every natural number n, n plus 0 equals n.',
    })
    expect(payload?.writtenBy).toBeTruthy()
    expect(env.steps.map((s) => s.step)).toEqual(['statement'])
    expect(env.formalPrompts[0]).toContain(CLAIM)
    // The reader sees only the Lean text, or it would just repeat the sentence.
    expect(env.readPrompts[0]).toContain(STATEMENT)
    expect(env.readPrompts[0]).not.toContain(CLAIM)
    // Nothing is stored as a theorem before the researcher approves the statement.
    expect(proofRow(env)).toBeUndefined()

    await approve(env.runner)
    expect(proofRow(env)).toMatchObject({ status: 'verified', statement: STATEMENT, claim: CLAIM })
    // Approving does not ask the models to write it again.
    expect(env.formalPrompts).toHaveLength(1)
    expect(env.readPrompts).toHaveLength(1)
  })

  it('is written again with Lean’s error when it does not compile', async () => {
    const env = start({ statements: ['theorem a : BROKEN', 'axiom a : False', STATEMENT] })
    expect((await ask(env))?.statement).toBe(STATEMENT)
    expect(env.formalPrompts[1]).toContain("unknown identifier 'BROKEN'")
    expect(env.formalPrompts[2]).toContain('declares an axiom')
  })

  it('ends the job when three tries do not compile', async () => {
    const bad = 'theorem a : BROKEN'
    const env = start({ statements: [bad, bad, bad, STATEMENT] })
    expect(await ask(env)).toBeUndefined()
    expect(env.runner.list()[0]?.error).toMatch(/could not write the sentence in Lean.*BROKEN/s)
  })

  it('still asks the researcher when nobody could read it back', async () => {
    const env = start({ statements: [STATEMENT], readBack: new Error('no answer') })
    expect(await ask(env)).toMatchObject({ statement: STATEMENT, readBack: null })
  })

  it('needs a sentence or a statement', () => {
    const env = start()
    expect(() => env.runner.enqueue('experiments', 'experiments.prove', {})).toThrow(
      /statement.*or.*sentence/,
    )
  })
})

describe('a sandbox that fails', () => {
  const noDocker: ExecResult = {
    code: 125,
    stdout: '',
    stderr: 'docker: Cannot connect to the Docker daemon at unix:///var/run/docker.sock.',
    timedOut: false,
  }
  const outOfMemory: ExecResult = { code: 137, stdout: '', stderr: '', timedOut: false }

  it.each([
    ['Docker stops', noDocker],
    ['the memory runs out', outOfMemory],
  ])('does not call the statement invalid when %s', async (_name, result) => {
    const env = start({ answers: ['by simp'], breaks: { statement: result } })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: STATEMENT })
    await approve(env.runner)
    // The job's own retry finds a working sandbox.
    expect(proofRow(env)).toMatchObject({ status: 'verified' })
  })

  it('does not use up an attempt when Docker stops', async () => {
    const env = start({ answers: ['by simp', 'by simp'], breaks: { check: noDocker } })
    env.runner.enqueue('experiments', 'experiments.prove', { statement: STATEMENT, attempts: 1 })
    await approve(env.runner)
    expect(proofRow(env)).toMatchObject({ status: 'verified', attempts: 1 })
  })
})
