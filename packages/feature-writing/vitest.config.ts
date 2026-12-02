import { defineProject } from 'vitest/config'

export default defineProject({
  test: {
    name: 'feature-writing',
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
