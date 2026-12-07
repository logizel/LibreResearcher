# Orca-style window and look

Date: 2026-12-07. Owner: P1. Branch: `p1/orca-shell`.

## Why

The researcher said the current UI "looks ancient and the workflow is terrible". The window
is one flat list of eight links, and approving a step or checking an agent means leaving the
screen you are on. Only one screen is open at a time. The ask: make LibreResearcher look and
work like Orca (github.com/stablyai/orca, MIT licensed), with both its look and its layout.

## What we take from Orca

- **The look.** shadcn "new-york" on neutral greys. Near-black primary buttons, a grey shell
  frame, a white content panel with rounded corners, faint 1px borders, dense 13–14px text,
  the Geist font and a real dark theme (switched by a `.dark` class, as Orca does).
- **The layout.** A left sidebar with sections, tabs above the main panel and a right panel
  you can hide. Status dots show which agent is working and which one needs you.

We copy class strings and colors from Orca's MIT files. We do not copy its name, logo or its
terminal and git code. Credit: `packages/ui/THIRD_PARTY_NOTICES.md`.

## The window

```
┌ ☰ ◀ ▶ │ Project name ▾ ─────────────────────────────── ◫ Activity (2) ┐  top strip
├──────────────┬─────────────────────────────────────────┬─────────────┤
│ Projects     │ [Literature] [Paper ×] [Writing ×]   +  │ NEEDS YOU   │
│ Inbox     2  ├─────────────────────────────────────────┤ RUNNING     │
│ Activity     │                                         │ RECENT      │
│ RESEARCH     │         the active tab's screen         │ (log of the │
│ ● Literature │                                         │  selected   │
│ ○ Ideas      │                                         │  job)       │
│ AGENTS       │                                         │             │
│ ◐ screening  │                                         │             │
│ ⚙ Settings ◑ │                                         │             │
└──────────────┴─────────────────────────────────────────┴─────────────┘
```

- **Left sidebar.** Contents:
  - `nav[aria-label="Main"]`: Get started (until setup is done), Projects, Inbox
    (`/approvals`, with a count), Activity (`/jobs`), then each area's nav items under
    "Research", then Settings in the footer.
  - Each area row shows a dot: amber when an approval waits, spinning when a job of that
    area runs. A job's area is the part of its `type` before the first dot.
  - "Agents" lists running and queued jobs as buttons. A click opens the right panel on that
    job. The rows are buttons, not links, so the e2e "click every nav link" test does not
    reach them.
- **Tabs.** Every screen opens in a tab.
  - Clicking a sidebar link switches to the tab with that address if one is open, or opens
    a new one.
  - A link inside a screen, or back and forward, changes the active tab's address, like a
    browser.
  - Tabs are kept per project in `localStorage`, and closing the last one opens Projects.
  - Only the active tab is rendered. Hidden tabs would put duplicate text in the page,
    which breaks Playwright's strict locators.
- **Right panel ("Activity").** Pending approvals (each opens an `ApprovalCard` in place),
  running jobs with `ProgressSummary` and recent jobs. Selecting a job shows its log. The
  Inbox and Activity pages stay as full pages, and the e2e tests use them.
- **Top strip.** It sits inside the window: we keep the native frame, because a frameless
  window on Linux is a separate job. It holds the sidebar toggle, back and forward, the
  project menu and the panel toggle with a count.
- **Shortcuts.**
  - Ctrl/Cmd+B: sidebar.
  - Ctrl/Cmd+J: panel.
  - Ctrl/Cmd+W: close tab.
  - Ctrl+Tab and Ctrl+Shift+Tab: next and previous tab.
  - Ctrl/Cmd+1…9: go to that tab.

## Code layout

- `packages/ui` (P1) contents:
  - Tokens and base styles: `tailwind.css`, which also absorbs the unused `tokens.css`.
  - `cn()`.
  - The shared components, restyled the Orca way with the same props, so P2 and P3 change
    nothing: Button, Badge, Card, Alert, Tabs, ApprovalCard, ProgressLog and
    ProgressSummary. They gain extra optional variants and sizes.
  - New parts: Input, Textarea, Label, Tooltip, DropdownMenu, Kbd, StatusDot, EmptyState,
    the sidebar parts, TabStrip, the new `AppShell` slots and `useTheme`.
- `apps/desktop` (P1) contents:
  - Wiring: `App.tsx`, a new `shell/` folder (Sidebar, TopStrip, ActivityPanel, `useTabs`,
    `useShortcuts`, tab titles) and the restyled `app.css`.
  - Fonts: `@fontsource-variable/geist` and `geist-mono`.
  - Tailwind `content`: every feature package, so classes used only in Ideas, Writing or
    Experiments get built.
- **Colors.** Defined as CSS variables. Tailwind gets
  `color-mix(in srgb, var(--x) calc(<alpha-value> * 100%), transparent)`, so `bg-primary/10`
  works. In Tailwind 3 it silently did nothing before. The old names (`bg`, `surface`, `text`,
  `text-muted`, `primary-text`, `danger`) stay as aliases. `green`, `amber` and `hover` were
  used but never defined, so they are added.
- **New packages.**
  - `packages/ui`: `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge@2` (the
    line that supports Tailwind 3) and `lucide-react`.
  - `apps/desktop`: the two font packages.
  - Shared versions go in the catalog. None has native code.
- **Untouched.** `modules.ui.ts`, `modules.worker.ts`, `packages/contracts`, and every
  feature package's own files, including P3's `writing.css`, which reads the `--lr-*`
  variables and so follows the new colors.

## Steps

1. Install the packages, write the tokens and the Tailwind config, and add the fonts.
2. Port the components into `packages/ui` and keep their tests green.
3. Write the new `AppShell` and the sidebar, tab and panel parts, with tests.
4. Wire the desktop: `useTabs`, the sidebar, the top strip, the activity panel and the
   shortcuts.
5. Restyle the desktop screens (`app.css`, Jobs, Approvals, Projects, Settings, Welcome).
6. Run `pnpm lint && pnpm typecheck && pnpm test && pnpm build`, then run the smoke e2e
   test and take screenshots in light and dark mode to check the look.

## Left for later

- A frameless window with our own window buttons, like Orca's.
- A command palette (Cmd+K).
- Literature's sub-pages in the sidebar. This needs an optional `children` field on
  `FeatureUI.nav`, which is a contract change that P2 and P3 must approve.
- P3 restyling `writing.css` to the new components.
