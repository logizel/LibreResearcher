import { describe, expect, it } from 'vitest'
import {
  leanErrors,
  leanFiles,
  parseCheckOutput,
  parseStatement,
  proofProblems,
} from '../src/proofs/lean'

describe('parseStatement', () => {
  it('finds the theorem, its name and the definitions before it', () => {
    const s = parseStatement(
      'open Nat\n\ndef double (n : ℕ) : ℕ := 2 * n\n\ntheorem double_even (n : ℕ) : Even (double n)',
    )
    expect(s.theorem).toBe('double_even')
    expect(s.preamble).toBe('open Nat\n\ndef double (n : ℕ) : ℕ := 2 * n')
    expect(s.header).toBe('theorem double_even (n : ℕ) : Even (double n)')
  })

  it('drops a sorry the researcher left as the proof, and reads lemma and dotted names', () => {
    expect(parseStatement('lemma Nat.my_add (a b : ℕ) : a + b = b + a := by sorry')).toMatchObject({
      theorem: 'Nat.my_add',
      header: 'lemma Nat.my_add (a b : ℕ) : a + b = b + a',
    })
    expect(parseStatement('theorem t : 1 = 1 := sorry').header).toBe('theorem t : 1 = 1')
  })

  it('refuses a statement that could not be checked honestly', () => {
    expect(() => parseStatement('def x := 1')).toThrow(/theorem/)
    // An axiom would let anything be proved, and the check would refuse it later anyway.
    expect(() => parseStatement('axiom cheat : False\ntheorem t : False')).toThrow(/axiom/)
    expect(() => parseStatement('def f : ℕ := sorry\ntheorem t : f = f')).toThrow(/sorry/)
    expect(() => parseStatement('import Mathlib.Tactic\ntheorem t : 1 = 1')).toThrow(/import/)
    // Private and namespaced names change between the two files, so the check could not find them.
    expect(() => parseStatement('private theorem t : 1 = 1')).toThrow(/private/)
    expect(() => parseStatement('namespace A\ntheorem t : 1 = 1')).toThrow(/namespace/)
    expect(() => parseStatement('theorem t : 1 = 1 := by simp')).toThrow(/proof/)
  })
})

describe('leanFiles', () => {
  it('writes the statement with sorry, and the same statement with the proof', () => {
    const s = parseStatement('def two : ℕ := 2\ntheorem t : two = 2')
    const files = leanFiles(s, 'by\n  rfl')
    expect(files['LrStatement.lean']).toBe(
      'import Mathlib\n\ndef two : ℕ := 2\n\ntheorem t : two = 2 := by\n  sorry\n',
    )
    expect(files['LrProof.lean']).toBe(
      'import Mathlib\n\ndef two : ℕ := 2\n\ntheorem t : two = 2 := by\n  rfl\n',
    )
  })

  it('accepts a proof written with or without the leading :=', () => {
    const s = parseStatement('theorem t : 1 = 1')
    expect(leanFiles(s, ':= rfl')['LrProof.lean']).toContain('theorem t : 1 = 1 := rfl\n')
  })
})

describe('proofProblems', () => {
  it('passes an ordinary tactic proof', () => {
    expect(proofProblems('by\n  intro n\n  simp [Nat.add_comm]\n  omega')).toEqual([])
    expect(proofProblems('by\n  set_option maxHeartbeats 400000 in\n  norm_num')).toEqual([])
  })

  it('names the tricks it refuses before Lean even runs', () => {
    expect(proofProblems('by sorry')).toEqual([expect.stringContaining('sorry')])
    expect(proofProblems('by\n  native_decide')).toEqual([expect.stringContaining('native_decide')])
    expect(proofProblems('by decide\naxiom h : False')).toEqual([expect.stringContaining('axiom')])
    expect(proofProblems('by\n  set_option debug.skipKernelTC true in\n  simp')).toEqual([
      expect.stringContaining('set_option'),
    ])
    expect(proofProblems('rfl\n#print axioms t')).toEqual([expect.stringContaining('#')])
    expect(proofProblems('by\n  run_tac pure ()')).toEqual([expect.stringContaining('run_tac')])
  })

  it('does not flag a word that only contains a refused one', () => {
    expect(proofProblems('by\n  exact sorryFreeLemma')).toEqual([])
  })
})

describe('parseCheckOutput', () => {
  // The check runs in a container of its own, after the proof's container has stopped, so its
  // output holds nothing the proof printed.
  it('reads a verified proof and its axioms', () => {
    const out = 'LRCHECK {"ok":true,"axioms":["propext","Quot.sound"],"constants":1}\n'
    expect(parseCheckOutput(out, 0)).toEqual({
      verified: true,
      axioms: ['propext', 'Quot.sound'],
      reason: null,
    })
  })

  it('reads a proof the trusted check refused', () => {
    const out =
      'LRCHECK {"ok":false,"reason":"the proof rests on axioms beyond the standard three: [sorryAx]","axioms":["sorryAx"]}\n'
    expect(parseCheckOutput(out, 1)).toEqual({
      verified: false,
      axioms: ['sorryAx'],
      reason: expect.stringContaining('sorryAx'),
    })
  })

  it('never calls anything verified without the check’s own line at exit code 0', () => {
    expect(parseCheckOutput('some noise\n', 0).verified).toBe(false)
    expect(parseCheckOutput('LRCHECK {"ok":true,"axioms":[]}\n', 1).verified).toBe(false)
    expect(parseCheckOutput('LRCHECK not json\n', 0).verified).toBe(false)
    // Only the last line counts: the check prints exactly one, at the very end.
    const twice = 'LRCHECK {"ok":true,"axioms":[]}\nLRCHECK {"ok":false,"reason":"no"}\n'
    expect(parseCheckOutput(twice, 0).verified).toBe(false)
  })
})

describe('leanErrors', () => {
  it('keeps Lean’s errors, the part a prover can learn from, and drops the rest', () => {
    const out = [
      'LrProof.lean:4:2: error: unsolved goals',
      'n : ℕ',
      '⊢ n + 0 = n',
      'LrProof.lean:2:0: warning: unused variable `h`',
    ].join('\n')
    const errors = leanErrors(out)
    expect(errors).toContain('unsolved goals')
    expect(errors).toContain('⊢ n + 0 = n')
    expect(errors).not.toContain('unused variable')
  })
})
