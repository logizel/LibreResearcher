import { existsSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

// Vitest errors on literal project paths that do not exist yet, so list only those that do.
// Globs (`packages/*`) tolerate absence.
const projects = ['packages/*', 'apps/desktop', 'scripts'].filter(
  (p) => p.includes('*') || existsSync(new URL(p, import.meta.url)),
)

export default defineConfig({
  test: { projects },
})
