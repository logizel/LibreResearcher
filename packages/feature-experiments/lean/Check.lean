/-
The trusted half of the proof check. Two files were compiled before it runs, both as the module
`LrTheorem`, each in a folder of its own:

* `/stmt`: the statement the researcher approved, with `sorry` as its proof;
* `/proof`: the same statement with the proof the prover wrote.

Nothing in `/proof` is trusted, not even its compiled form: a proof can switch off the kernel, add
declarations without checking them, or change how commands parse. So this program loads both files as
data, runs no code from them, and then:

1. checks that the theorem has exactly the approved type, and that every definition the type rests on
   is the same in both files, so that the words of the statement keep their meaning;
2. gives every declaration of the proof file to Lean's kernel again, in a fresh environment that
   holds only Mathlib (`Lean.Kernel.Environment.replay`, which Lean itself provides for this);
3. follows everything the theorem rests on, and checks that it ends in no axiom beyond the standard
   three.

It prints one line, `LRCHECK {...}`, and exits 0 only when every step passes.
-/
import Lean
import Lean.Replay
open Lean

/-- The axioms every Lean proof may use: propositional extensionality, choice, and quotients. -/
def allowedAxioms : List Name := [``propext, ``Classical.choice, ``Quot.sound]

def report (ok : Bool) (fields : List (String × Json)) : IO UInt32 := do
  IO.println s!"LRCHECK {(Json.mkObj (("ok", toJson ok) :: fields)).compress}"
  return if ok then 0 else 1

def fail (reason : String) (fields : List (String × Json) := []) : IO UInt32 :=
  report false (("reason", toJson reason) :: fields)

abbrev Constants := Std.HashMap Name ConstantInfo

/-- The constants a compiled file declares. Reads the file as data: nothing it imports is loaded. -/
def load (folder : System.FilePath) : IO Constants := do
  let (data, _) ← readModuleData (folder / "LrTheorem.olean")
  return data.constants.foldl (init := {}) fun m c => m.insert c.name c

/-- Every constant that a declaration names: in its type, its value, and the parts of its type. -/
def uses (ci : ConstantInfo) : Array Name :=
  ci.type.getUsedConstants ++
  match ci.value? (allowOpaque := true) with
  | some v => v.getUsedConstants
  | none => match ci with
    | .inductInfo v => (v.all ++ v.ctors).toArray
    | .ctorInfo v => #[v.induct]
    | .recInfo v => v.all.toArray
    | _ => #[]

/-- Everything reachable from `start` through the constants that `find?` knows. -/
def reach (find? : Name → Option ConstantInfo) (start : Array Name) : Std.HashSet Name := Id.run do
  let mut seen : Std.HashSet Name := {}
  let mut todo := start
  while !todo.isEmpty do
    let n := todo.back!
    todo := todo.pop
    if seen.contains n then continue
    seen := seen.insert n
    if let some ci := find? n then
      for d in uses ci do
        unless seen.contains d do todo := todo.push d
  return seen

/-- Whether two constants of the same name are the same declaration. -/
def same (a b : ConstantInfo) : Bool :=
  a.levelParams == b.levelParams && a.type == b.type &&
  match a, b with
  | .defnInfo x, .defnInfo y => x.value == y.value && x.safety == y.safety
  | .thmInfo x, .thmInfo y => x.value == y.value
  | .opaqueInfo x, .opaqueInfo y => x.value == y.value && x.isUnsafe == y.isUnsafe
  | .inductInfo x, .inductInfo y =>
    x.numParams == y.numParams && x.all == y.all && x.ctors == y.ctors && x.isUnsafe == y.isUnsafe
  | .ctorInfo x, .ctorInfo y => x.induct == y.induct && x.cidx == y.cidx
  | .recInfo x, .recInfo y => x.all == y.all
  | _, _ => false

def check (thm : Name) : IO UInt32 := do
  let stated ← load "/stmt"
  let some (.thmInfo approved) := stated[thm]?
    | fail s!"the statement does not declare the theorem {thm}"
  let proved ← load "/proof"
  let some (.thmInfo proven) := proved[thm]?
    | fail s!"the proof file has no theorem {thm}"

  -- 1. The same statement, made of the same definitions.
  unless proven.type == approved.type && proven.levelParams == approved.levelParams do
    return ← fail "the proof file states a different theorem than the approved statement"
  let meaning := reach (stated[·]?) approved.type.getUsedConstants
  if meaning.contains ``sorryAx then
    return ← fail "the statement itself rests on sorry"
  for n in meaning do
    let some a := stated[n]? | continue
    if a matches .axiomInfo _ then
      return ← fail s!"the statement rests on an axiom of its own, {n}"
    let some b := proved[n]? | return ← fail s!"the proof file does not define {n}"
    unless same a b do return ← fail s!"the proof file defines {n} differently"

  -- 2. The kernel, on every declaration of the proof file, with nothing but Mathlib before it.
  initSearchPath (← findSysroot)
  let mathlib ← importModules #[{ module := `Mathlib }] {}
  let checked ← try
      mathlib.toKernelEnv.replay proved
    catch e => return ← fail s!"Lean's kernel rejected the proof: {e}"
  let some (.thmInfo final) := checked.find? thm
    | fail "the kernel did not add the theorem"
  unless final.type == approved.type do
    return ← fail "the theorem the kernel accepted is not the approved statement"

  -- 3. What it rests on, all the way down, Mathlib included.
  let rests := reach checked.find? #[thm]
  let axioms := rests.toList.filter fun n => checked.find? n matches some (.axiomInfo _)
  let extra := axioms.filter (!allowedAxioms.contains ·)
  let fields := [("axioms", toJson (axioms.map toString)), ("constants", toJson proved.size)]
  if extra.isEmpty then report true fields
  else fail s!"the proof rests on axioms beyond the standard three: {extra}" fields

def main (args : List String) : IO UInt32 := do
  let some name := args.head? | fail "no theorem name was given"
  try check name.toName
  catch e => fail s!"the check could not run: {e}"
