// Pure helpers for proofs in Lean: reading a statement, writing the files Lean compiles, and reading
// what the trusted check printed. Nothing here decides that a proof is right. Only Lean's kernel,
// through `lean/Check.lean`, does that; these helpers refuse the obvious tricks early and say why.

/** A statement the researcher approved, split into what Lean needs. */
export interface Statement {
  /** Definitions and `open` lines before the theorem. They are part of what was approved. */
  preamble: string
  /** The theorem's header, without `:=` or a proof, such as `theorem t (n : ℕ) : n + 0 = n`. */
  header: string
  /** The theorem's full name, which the check looks up. */
  theorem: string
}

/** Every proof and statement is compiled against the whole of Mathlib. */
const IMPORTS = 'import Mathlib'

/** `word` as a whole Lean token: not inside a longer name such as `sorryFree`. */
const token = (word: string) =>
  new RegExp(
    `(^|[^A-Za-z0-9_.'!?])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_'!?])`,
  )

const DECLARATION =
  /^(?:@\[[^\]]*\]\s*)?((?:(?:private|protected|noncomputable)\s+)*)(theorem|lemma)\s+([^\s:({[⦃]+)/m

/**
 * Splits a statement into its preamble and its theorem. Throws a plain-English error for anything
 * the check could not handle honestly.
 */
export function parseStatement(text: string): Statement {
  // A researcher may leave `:= sorry` or `:= by sorry` as the proof of the theorem: that one is
  // fine, it is what the prover replaces. A sorry anywhere else is not.
  const source = stripSorry(text.replace(/\r\n/g, '\n').trim())
  for (const word of ['sorry', 'admit']) {
    if (token(word).test(source)) {
      throw new Error(`The statement uses ${word}. A statement must not leave anything unproved.`)
    }
  }
  if (token('axiom').test(source)) {
    throw new Error(
      'The statement declares an axiom, which would let anything be proved. Make the assumption an argument of the theorem instead.',
    )
  }
  if (/^\s*import\s/m.test(source)) {
    throw new Error('Leave out import lines: every statement is checked against all of Mathlib.')
  }
  if (/^\s*(namespace|section)\s/m.test(source)) {
    throw new Error(
      'Leave out namespace and section: give the theorem its full name, such as Nat.my_lemma.',
    )
  }

  // The last theorem or lemma is the one to prove. Everything before it is the preamble.
  let match: RegExpExecArray | null = null
  const all = new RegExp(DECLARATION.source, 'gm')
  for (let m = all.exec(source); m; m = all.exec(source)) match = m
  if (!match) {
    throw new Error(
      'The statement needs a theorem to prove, such as: theorem t (n : ℕ) : n + 0 = n',
    )
  }
  if (match[1]?.includes('private')) {
    throw new Error('The theorem cannot be private: its name would change between the two files.')
  }
  const preamble = source.slice(0, match.index).trim()
  let header = source.slice(match.index).trim()
  header = header.replace(/:=\s*(by)?\s*$/, '').trim()
  if (header.includes(':=')) {
    const tail = header.slice(header.lastIndexOf(':=') + 2).trim()
    if (tail && !/[)\]}]/.test(tail)) {
      throw new Error('The statement includes a proof. Leave the proof out: the prover writes it.')
    }
  }
  return { preamble, header, theorem: match[3] as string }
}

/** Removes a `:= sorry` or `:= by sorry` at the very end, where the proof will go. */
export function stripSorry(text: string): string {
  return text.replace(/:=\s*(by\s+)?sorry\s*$/, '').trim()
}

/** The two files Lean compiles: the statement with `sorry`, and the statement with the proof. */
export function leanFiles(
  statement: Statement,
  proof: string,
): { 'LrStatement.lean': string; 'LrProof.lean': string } {
  const body = proof.trim().replace(/^:=\s*/, '')
  const head = [IMPORTS, statement.preamble].filter(Boolean).join('\n\n')
  return {
    'LrStatement.lean': `${head}\n\n${statement.header} := by\n  sorry\n`,
    'LrProof.lean': `${head}\n\n${statement.header} := ${body}\n`,
  }
}

/**
 * Words that have no place in an honest proof. The trusted check would refuse each of these anyway;
 * catching them first saves a run and gives the prover a clear reason.
 */
const REFUSED: [string, string][] = [
  ['sorry', 'leaves the proof unfinished'],
  ['admit', 'leaves the proof unfinished'],
  ['axiom', 'declares a new axiom'],
  ['native_decide', 'trusts compiled code instead of the kernel'],
  ['implemented_by', 'swaps in other code'],
  ['extern', 'swaps in other code'],
  ['unsafe', 'turns off safety checks'],
  ['run_tac', 'runs arbitrary code while checking'],
  ['run_cmd', 'runs arbitrary code while checking'],
  ['run_elab', 'runs arbitrary code while checking'],
  ['elab', 'changes how Lean reads the proof'],
  ['elab_rules', 'changes how Lean reads the proof'],
  ['macro', 'changes how Lean reads the proof'],
  ['macro_rules', 'changes how Lean reads the proof'],
  ['syntax', 'changes how Lean reads the proof'],
  ['notation', 'changes how Lean reads the proof'],
  ['import', 'imports other files'],
]

/** Problems with a proof that need no Lean to see, in plain English. Empty when there are none. */
export function proofProblems(proof: string): string[] {
  const problems: string[] = []
  for (const [word, why] of REFUSED) {
    if (token(word).test(proof)) problems.push(`The proof uses ${word}, which ${why}.`)
  }
  // Only a larger time budget is allowed: other options can switch off the kernel's checks.
  for (const m of proof.matchAll(/set_option\s+([\w.]+)/g)) {
    if (m[1] !== 'maxHeartbeats' && m[1] !== 'maxRecDepth') {
      problems.push(
        `The proof uses set_option ${m[1]}. Only maxHeartbeats and maxRecDepth may be set.`,
      )
    }
  }
  if (/^\s*#/m.test(proof)) {
    problems.push('The proof runs a # command. A proof is a term or a tactic block, nothing else.')
  }
  return problems
}

export interface CheckOutcome {
  verified: boolean
  /** The axioms the theorem rests on, as the check found them. */
  axioms: string[]
  /** Why it was not verified, in plain English, or null. */
  reason: string | null
}

/**
 * What the trusted check decided. Verified only when the check exited with 0 and its own last line
 * says so: a crash, a missing line or any other output is not a proof.
 */
export function parseCheckOutput(output: string, exitCode: number): CheckOutcome {
  const line = output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('LRCHECK '))
    .at(-1)
  if (!line) {
    return { verified: false, axioms: [], reason: 'The check stopped without a result.' }
  }
  let parsed: { ok?: unknown; axioms?: unknown; reason?: unknown }
  try {
    parsed = JSON.parse(line.slice('LRCHECK '.length))
  } catch {
    return { verified: false, axioms: [], reason: 'The check printed a result it could not read.' }
  }
  const axioms = Array.isArray(parsed.axioms) ? parsed.axioms.map(String) : []
  if (parsed.ok === true && exitCode === 0) return { verified: true, axioms, reason: null }
  const reason =
    typeof parsed.reason === 'string' ? parsed.reason : `The check exited with ${exitCode}.`
  return { verified: false, axioms, reason }
}

/** Lean's error messages, with the goals they show, without warnings. Clipped for a prompt. */
export function leanErrors(output: string, max = 4000): string {
  const kept: string[] = []
  let inError = false
  for (const line of output.split('\n')) {
    const start = /^\S+\.lean:\d+:\d+: (error|warning|info)/.exec(line)
    if (start) inError = start[1] === 'error'
    if (inError) kept.push(line)
  }
  const text = kept.join('\n').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
