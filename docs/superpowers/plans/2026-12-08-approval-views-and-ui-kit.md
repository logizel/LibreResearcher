# Approval views and more Beautiful UI components

The app passes lint, typecheck and its 961 tests. Checked against `LibreResearcher.pdf`, the
gaps are in the window, not the worker:

- Four of the six approvals (chosen gap, experiment setup, review points, submission) cannot be
  answered in the Assistant. It sends the researcher to another screen. The experiment setup has
  no screen at all: the Assistant's link opens Experiments, which never shows the pending setup,
  and the Inbox shows it as raw JSON.
- Beautiful UI (beautifului.dev, MIT) has components we have not used yet: recommendation card,
  context cards, search, filter chips, glide menu, flowchart, selection actions.
- `docs/architecture.md` still says "only the walking skeleton exists".

## Calls made

- **Approval views (contract, additive).** `FeatureUI.approvals?` maps an approval kind to a
  component that shows the proposal and answers it. The Assistant and the Inbox use the view of
  the module that owns the approval's job, and fall back to the JSON card.
  - ideas `chosen_gap`: the gaps as recommendation cards with a score meter; pick one.
  - experiments `experiment_setup`: metric, goal, Python, packages, limits, network, data, notes,
    and the three scripts in code blocks; approve or reject with a reason.
  - writing `generic` (review points): the points as a checklist, the area chair's preselected.
  - writing `submission`: the checks as pass/fail rows, the statement to tick, sign off.
- **Components, hand-ported into `@libre/ui`** (not `npx shadcn add`: the registry's
  `foundation.css` replaces our tokens). Each is rewritten with props and our tokens, and credited
  in `THIRD_PARTY_NOTICES.md`.
  - `RecommendationCard`, `SignalMeter`, `ValuePill`, `EntityChip`
  - `ContextCards`: the passages an answer rests on
  - `CommandPalette` (from Search + GlideMenu): Ctrl/Cmd+K for screens, commands and projects
  - `FilterChips` (from Filter Table): status filter on Papers and Screening
  - `GlideMenu`: one hover layer that glides between rows
  - `ResearchFlow` (from Flowchart): the thirteen steps of the PDF, done / now / next
  - `SelectionActions`: select text in the editor, then "Find support" or "Verify claim"
- Use them in the Assistant (flow stepper, context cards), Ideas (gap cards), Papers and
  Screening (filter chips), the editor (selection actions) and the shell (palette).

## Order

1. Contract `FeatureUI.approvals?` and its test.
2. `@libre/ui` components and tests.
3. The four approval views, wired into the Assistant and the Inbox.
4. Palette, flow stepper, filter chips, selection actions.
5. Docs (architecture, contracts, notices), lint, typecheck, test, build.
