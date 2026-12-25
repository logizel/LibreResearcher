#!/bin/sh
# Runs inside the Lean image. Each step is a container of its own, with its own mounts, so a proof
# can never change what the next step reads:
#
#   statement: /src (read-only) -> /stmt     compiles the approved statement, once per proof job
#   proof:     /src (read-only) -> /proof    compiles one attempt; the only folder it may write
#   check:     /stmt, /proof, /check, all read-only    runs the trusted check on both
#
# Both files are compiled under one module name, LrTheorem. Lean puts the module's name inside some
# of the names it makes, so only then can the check compare the two files exactly.
set -eu
LEAN_PATH="$(cat /opt/lr/leanpath)"
export LEAN_PATH
compile() {
  mkdir -p /tmp/src
  cp "/src/$1" /tmp/src/LrTheorem.lean
  cd /tmp/src
  # A letter nobody declared is an error, as in Mathlib. By default Lean reads it as "for any",
  # which would turn a typo in a statement into another theorem.
  exec lean -DautoImplicit=false -DrelaxedAutoImplicit=false --root=/tmp/src -o "$2/LrTheorem.olean" LrTheorem.lean
}
case "${1:-}" in
  statement) compile LrStatement.lean /stmt ;;
  proof) compile LrProof.lean /proof ;;
  check) exec lean --run /check/Check.lean "$LR_THEOREM" ;;
  *)
    echo "usage: check.sh statement|proof|check" >&2
    exit 64
    ;;
esac
