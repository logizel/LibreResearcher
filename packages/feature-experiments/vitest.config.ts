import { defineProject } from 'vitest/config'

export default defineProject({
  test: {
    name: 'feature-experiments',
    include: ['test/**/*.test.{ts,tsx}'],
  },
})
