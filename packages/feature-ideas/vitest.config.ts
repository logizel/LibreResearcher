import { defineProject } from 'vitest/config'

export default defineProject({
  test: {
    name: 'feature-ideas',
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
