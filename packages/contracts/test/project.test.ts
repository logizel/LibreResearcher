import { describe, expect, it } from 'vitest'
import { PlannerInputSchema, PlannerOutputSchema } from '../src'

describe('planner schemas', () => {
  it('input and output pair', () => {
    expect(
      PlannerInputSchema.safeParse({ topic: 't', venue: 'v', yearFrom: 2020, yearTo: 2024 })
        .success,
    ).toBe(true)
    expect(PlannerOutputSchema.safeParse({}).success).toBe(false)
  })
})
