# Finish everything in LibreResearcher.pdf

Branch `finish-pdf`. The user lifted the P1/P2/P3 split for this work ("forget about all P1 P2
P3"). Contract changes stay additive (new optional members only).

## Order

All six steps are done (2026-12-07). `pnpm lint`, `pnpm typecheck`, `pnpm test` and the integration and smoke e2e tests pass.

1. **Contracts (additive).** `PassagesPort.listPassages?`, `PapersPort.getBrief?` and
   `PapersPort.listSearchLog?`, the shared job `literature.importPapers`, and the shared job
   `ideas.findGaps`. Document what `searchPassages` does with blank text and `limit`, and make the
   fake follow it.
2. **Literature fixes.** Run the local models in their own thread (finding 5), keep why a paper
   failed (finding 3), CPU-only torch, a per-paper Docling time limit, and a longer limit for the
   first install (finding 9). Re-check the hidden-text over-flagging (finding 8). Send progress
   data. Add the new port methods, the import job and a library chat ("Ask the library").
3. **Ideas.** Gap finder (agent 4), idea debate (agent 5) with the `chosen_gap` approval, a real
   `IdeasPort`, and screens for the gap list and the argument map. Delete the demo.
4. **Writing.** Fix finding 2: load cited passages by id, and add a passage picker. Drafting agent
   (agent 7, `writing.draft`) and mock reviewers (agent 8) with an area chair, where points go back
   to research, experiment or drafting. Venue profiles. Final checks: DOI, similarity, venue rules.
   The AI-use statement and the search methodology, built from the audit log. Export through Pandoc
   (Word, LaTeX, PDF through Typst) with BibTeX and CSL, after the `submission` approval. Zotero
   sync and import. Delete the demo.
5. **Platform.** Electron fuses, an Intel macOS build, signing steps that run only when secrets
   exist, and citation-accuracy tests in CI.
6. **Docs.** Update the architecture "As built" notes, the plans and the M2 checkpoint.

## Not doable from here

- Signing certificates and an Apple account.
- Trying the app on a real Mac or Windows machine, and on real keyrings.
- A run with a real key.
- Tagging and publishing a release, and making the GHCR package public. These are outward-facing,
  so ask first.
