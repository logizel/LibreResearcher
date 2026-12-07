import { describe, expect, it } from 'vitest'
import { readDraft } from '../src/agent'

const answer = {
  metric: ' accuracy ',
  goal: 'Maximize',
  method: 'print(1)',
  eval: 'print(2)',
}

describe('readDraft', () => {
  it('fills in what a small model leaves out and normalises the goal', () => {
    expect(readDraft(answer)).toEqual({
      metric: 'accuracy',
      goal: 'maximize',
      requirements: [],
      prepare: null,
      method: 'print(1)',
      eval: 'print(2)',
      notes: '',
    })
  })

  it('refuses an unclear goal, an unpinned package, or a missing script', () => {
    expect(() => readDraft({ ...answer, goal: 'better' })).toThrow(/not maximize or minimize/)
    expect(() => readDraft({ ...answer, requirements: ['numpy'] })).toThrow(/numpy.*name==version/)
    expect(() => readDraft({ ...answer, eval: ' ' })).toThrow(/left out/)
  })
})
