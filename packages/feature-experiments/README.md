# @libre/feature-experiments

**Owner:** P1. **Scope and tasks:** [`docs/plan/p1-platform.md`](../../docs/plan/p1-platform.md)

The experiment sandbox. Provides the runs port. It is a fake for now, marked `TODO(P1)`.

## Layout (copy this pattern)

| Path | What it is |
|---|---|
| `src/worker.ts` | Worker entry. Exports `experimentsModule` (`FeatureModule`): its jobs and any ports it provides. May use `@libre/core` and the database. |
| `src/renderer.tsx` | Renderer entry. Exports `experimentsUI` (`FeatureUI`): nav entries and routes. Runs in the browser page, so nothing it imports may reach Node, `@libre/core`, `better-sqlite3` or drizzle. `test/renderer-safety.test.ts` checks this. |
| `src/screens/` | React screens. |
| `src/jobs/` | Job handlers. `demo.ts` shows the approval pattern; delete it when real jobs exist. |
| `src/db/schema.ts` | Drizzle tables. Every table name starts with `exp_`. No foreign keys to other areas' tables. |
| `src/migrations.ts` | Exports `migrationsFolder`, the path of `drizzle/`. |
| `drizzle/` | Generated migrations. Run `pnpm db:generate` after changing the schema; never edit by hand. |

Depend only on `@libre/contracts`, `@libre/core` and `@libre/ui`. Never import another `@libre/feature-*` package (`pnpm lint` fails if you do).
