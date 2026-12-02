import { describe, expect, it } from 'vitest'
import { ClaimSchema } from '../src'

describe('writing schemas', () => {
  it('Claim status is restricted', () => {
    const c = {
      id: 'clm_00000000-0000-4000-8000-000000000001',
      sectionId: 'sec_00000000-0000-4000-8000-000000000001',
      text: 't',
      passageIds: [],
      runIds: [],
      status: 'unchecked',
    }
    expect(ClaimSchema.safeParse(c).success).toBe(true)
    expect(ClaimSchema.safeParse({ ...c, status: 'maybe' }).success).toBe(false)
  })
})
