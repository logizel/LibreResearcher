## What and why

<!-- A sentence or two. Link the plan item or issue if there is one. -->

## Area

<!-- Tick the one you worked in. -->

- [ ] Platform (apps/desktop, core, ui, experiments)
- [ ] Literature
- [ ] Ideas and writing
- [ ] Contracts (needs approval from both other owners)
- [ ] Docs, CI or tooling

## Checklist

- [ ] Only touches my own folders, or has the approvals it needs (someone else's folder: its owner; contracts: both other owners)
- [ ] Migration generated with my package's `db:generate` (or: no schema change)
- [ ] `pnpm lint && pnpm typecheck && pnpm test` pass
