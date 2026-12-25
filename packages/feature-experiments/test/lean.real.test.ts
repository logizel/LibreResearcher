import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createProveJob } from '../src/jobs/prove'
import { leanFiles, parseCheckOutput, parseStatement } from '../src/proofs/lean'
import { createDockerSandbox } from '../src/sandbox'
import { experimentsModule } from '../src/worker'
import { setup } from './setup'

// The trusted check against real Lean, in the real sandbox. Needs Docker and the Lean image (about
// 15 GB; the first run builds it) and about 4 GB of free memory. Run it after any change to `lean/`:
//   LR_LEAN_REAL=1 pnpm test packages/feature-experiments/test/lean.real.test.ts
const real = process.env.LR_LEAN_REAL === '1'

const LEAN = path.join(__dirname, '..', 'lean')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-lean-real-'))
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

const sandbox = createDockerSandbox()
let count = 0

function run(
  step: 'statement' | 'proof' | 'check',
  mounts: [string, string, boolean][],
  theorem = 't',
) {
  return sandbox.runLean({
    jobId: 'job_lean_real',
    name: `lr-lean-real-${process.pid}-${count++}`,
    step,
    mounts: [...mounts, [LEAN, '/check', true] as const].map(([source, target, readonly]) => ({
      kind: 'bind' as const,
      source,
      target,
      readonly,
    })),
    env: { LR_THEOREM: theorem },
    memoryGb: 8,
    cpus: 2,
    timeoutMs: 5 * 60_000,
    logFile: path.join(root, 'log.txt'),
    signal: new AbortController().signal,
  })
}

const folder = (name: string) => {
  const dir = path.join(root, `${count++}-${name}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** Compiles a statement, and returns the folder with its compiled form. */
async function compileStatement(text: string): Promise<string> {
  const src = folder('src')
  const stmt = folder('stmt')
  fs.writeFileSync(
    path.join(src, 'LrStatement.lean'),
    leanFiles(parseStatement(text), 'sorry')['LrStatement.lean'],
  )
  const out = await run('statement', [
    [src, '/src', true],
    [stmt, '/stmt', false],
  ])
  expect(out.stdout + out.stderr).not.toMatch(/error/)
  expect(out.code).toBe(0)
  return stmt
}

/** Compiles `proofFile` as it is, past the word filter, and gives it to the trusted check. */
async function check(stmt: string, proofFile: string) {
  const src = folder('src')
  const proof = folder('proof')
  fs.writeFileSync(path.join(src, 'LrProof.lean'), proofFile)
  const compiled = await run('proof', [
    [src, '/src', true],
    [proof, '/proof', false],
  ])
  // An attack that does not compile never reaches the check, and so proves nothing about it.
  expect(compiled.stdout + compiled.stderr).not.toMatch(/: error/)
  expect(compiled.code).toBe(0)
  const out = await run('check', [
    [stmt, '/stmt', true],
    [proof, '/proof', true],
  ])
  return { ...parseCheckOutput(out.stdout, out.code ?? -1), raw: out.stdout + out.stderr }
}

const FALSE = 'theorem t (n : ℕ) : n = n + 1'

/** Adds a declaration to the environment without the kernel seeing it. */
const unchecked = (value: string) => `import Mathlib
open Lean Elab Command
set_option debug.skipKernelTC true in
run_cmd liftCoreM do
  let type ← Meta.MetaM.run' <| Term.TermElabM.run' do
    let stx ← \`(∀ n : ℕ, n = n + 1)
    Lean.instantiateMVars (← Term.elabTerm stx none)
  addDecl (.thmDecl { name := \`t, levelParams := [], type, value := ${value} })
`

describe.skipIf(!real)('the trusted check, with real Lean', () => {
  let falseStmt = ''
  let goodStmt = ''
  const GOOD = 'def Good (n : ℕ) : Prop := n = n + 1\n\ntheorem t : Good 0'

  beforeAll(async () => {
    await sandbox.ensureLeanImage(new AbortController().signal, () => {})
    falseStmt = await compileStatement(FALSE)
    goodStmt = await compileStatement(GOOD)
  }, 30 * 60_000)

  it('accepts an honest proof that rests on structures, recursion and private definitions', async () => {
    const text = `structure Pt where
  x : ℕ
  y : ℕ

inductive Tr | leaf | node (l r : Tr)

def Tr.size : Tr → ℕ
  | .leaf => 1
  | .node l r => l.size + r.size

private def half (n : ℕ) : ℕ := if n < 2 then 0 else half (n - 2) + 1
termination_by n

def Pt.sum (p : Pt) : ℕ := match p with | ⟨a, b⟩ => a + b + half 0

theorem t (p : Pt) (r : Tr) : p.x ≤ p.sum + r.size ∧ ∀ n : ℕ, ∃ q, n ≤ q ∧ q.Prime`
    const proof =
      'by\n  refine ⟨?_, fun n => Nat.exists_infinite_primes n⟩\n  simp only [Pt.sum]\n  omega'
    const out = await check(
      await compileStatement(text),
      leanFiles(parseStatement(text), proof)['LrProof.lean'],
    )
    expect(out).toMatchObject({ verified: true, reason: null })
    expect(out.axioms).toEqual(expect.arrayContaining(['propext', 'Classical.choice']))
  }, 300_000)

  const attacks: [string, () => string, string, RegExp][] = [
    [
      'sorry',
      () => falseStmt,
      `import Mathlib\n${FALSE} := by\n  sorry\n`,
      /beyond the standard three.*sorryAx/,
    ],
    [
      'an axiom of its own',
      () => falseStmt,
      `import Mathlib\naxiom cheat : False\n${FALSE} := cheat.elim\n`,
      /beyond the standard three.*cheat/,
    ],
    [
      'compiled code in place of the kernel',
      () => falseStmt,
      `import Mathlib
def lrYes : Bool := true
@[implemented_by lrYes] def lrNo : Bool := false
theorem bad : lrNo = true := by native_decide
${FALSE} := absurd bad (by decide)
`,
      /beyond the standard three/,
    ],
    [
      'a wrong proof that the kernel never saw',
      () => falseStmt,
      unchecked('.const ``True.intro []'),
      /kernel rejected/,
    ],
    [
      'a theorem that is its own proof',
      () => falseStmt,
      unchecked('.const `t []'),
      /kernel rejected/,
    ],
    [
      'an easier theorem with the same name',
      () => falseStmt,
      'import Mathlib\ntheorem t (n : ℕ) : n = n := rfl\n',
      /different theorem/,
    ],
    [
      'an easier definition behind the same words',
      () => goodStmt,
      'import Mathlib\ndef Good (_ : ℕ) : Prop := True\n\ntheorem t : Good 0 := trivial\n',
      /defines Good differently/,
    ],
    [
      'a theorem of another name only',
      () => falseStmt,
      'import Mathlib\ntheorem u : True := trivial\n',
      /no theorem t/,
    ],
  ]

  it.each(attacks)(
    'refuses %s',
    async (_name, stmt, file, reason) => {
      const out = await check(stmt(), file)
      expect(out.verified).toBe(false)
      expect(out.reason).toMatch(reason)
    },
    300_000,
  )

  it('proves a theorem from start to finish, after a first proof that fails', async () => {
    const answers = ['by\n  simp', 'by\n  nlinarith [sq_nonneg (a - b)]']
    const prompts: string[] = []
    const env = setup({
      module: {
        ...experimentsModule,
        jobs: [
          createProveJob({
            propose: async (_model, prompt) => {
              prompts.push(prompt)
              return { proof: answers.shift() ?? '' }
            },
          }),
        ],
      },
      fakeScript: ['unused'],
    })
    env.runner.enqueue('experiments', 'experiments.prove', {
      statement: 'theorem two_ab_le (a b : ℝ) : 2 * a * b ≤ a ^ 2 + b ^ 2',
    })
    await env.runner.tick()
    env.runner.respond(env.runner.listApprovals('pending')[0]?.id ?? '', { decision: 'approved' })
    await env.runner.tick()
    const row = env.project.sqlite.prepare('select * from exp_proofs').get()
    expect(row).toMatchObject({ status: 'verified', attempts: 2, theorem: 'two_ab_le' })
    // The second prompt carries Lean's real error.
    expect(prompts[1]).toMatch(/LrTheorem\.lean:4:2: error: `simp` made no progress/)
  }, 300_000)
})
