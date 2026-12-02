import { describe, expect, it } from 'vitest'
import { uiModules } from '../src/modules.ui'
import { workerModules } from '../src/modules.worker'

const ORDER = ['literature', 'ideas', 'writing', 'experiments']

describe('module lists', () => {
  it('have all four areas in the same order', () => {
    expect(workerModules.map((m) => m.id)).toEqual(ORDER)
    expect(uiModules.map((m) => m.id)).toEqual(ORDER)
  })
})
