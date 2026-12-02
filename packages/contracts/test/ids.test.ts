import { describe, expect, it } from 'vitest'
import { newId, PassageIdSchema } from '../src'

describe('ids', () => {
  it('newId returns prefix_uuid', () => {
    expect(newId('pas')).toMatch(/^pas_[0-9a-f-]{36}$/)
  })

  it('newId values are unique', () => {
    expect(newId('run')).not.toBe(newId('run'))
  })

  it('schemas accept their own prefix and reject others', () => {
    expect(PassageIdSchema.safeParse(newId('pas')).success).toBe(true)
    expect(PassageIdSchema.safeParse(newId('pap')).success).toBe(false)
    expect(PassageIdSchema.safeParse('pas_not-a-uuid').success).toBe(false)
  })
})
