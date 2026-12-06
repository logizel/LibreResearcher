import { defineProject } from 'vitest/config'

export default defineProject({
  test: {
    name: 'desktop',
    // Playwright owns `e2e/`; it runs with `pnpm --filter @libre/desktop e2e`.
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
