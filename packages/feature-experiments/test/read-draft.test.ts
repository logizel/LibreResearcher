import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { draftPrompt, readDraft } from '../src/agent'

const answer = {
  metric: ' accuracy ',
  goal: 'Maximize',
  method: 'print(1)',
  eval: 'print(2)',
  fit: 'It holds the same kind of data.',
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
      notes: 'How the data fits the gap: It holds the same kind of data.',
    })
  })

  it('refuses an unclear goal, an unpinned package, or a missing script', () => {
    expect(() => readDraft({ ...answer, goal: 'better' })).toThrow(/not maximize or minimize/)
    expect(() => readDraft({ ...answer, requirements: ['numpy'] })).toThrow(/numpy.*name==version/)
    expect(() => readDraft({ ...answer, eval: ' ' })).toThrow(/left out/)
  })

  it('says so when the agent did not explain why the data fits the gap', () => {
    expect(readDraft({ ...answer, fit: undefined })).toMatchObject({
      notes: expect.stringMatching(/did not say how the data fits the gap/),
    })
  })

  it('passes on the reason when the agent says the gap cannot be tested here', () => {
    expect(readDraft({ cannot: ' It needs a quantum computer. ' })).toEqual({
      cannot: 'It needs a quantum computer.',
    })
  })

  const comparison = {
    ...answer,
    design: 'Compare',
    question: 'Does Adam shorten the delay?',
    method: 'os.environ["LR_CONDITION"]; os.environ["LR_SETTING"]',
    conditions: [
      { name: 'GD', settings: [{ lr: 1 }, { lr: 10 }] },
      { name: 'Adam', settings: [{ lr: 0.01 }, { lr: 0.03 }] },
    ],
    sanity: { metric: 'val_accuracy', op: '>', value: 0.9 },
  }

  it('reads a comparison with its conditions and its check', () => {
    expect(readDraft(comparison)).toMatchObject({
      question: 'Does Adam shorten the delay?',
      conditions: comparison.conditions,
      sanity: { metric: 'val_accuracy', op: '>=', value: 0.9 },
    })
  })

  it('refuses a comparison that is not fair, or whose method ignores the condition', () => {
    const uneven = [comparison.conditions[0], { name: 'Adam', settings: [{ lr: 0.01 }] }]
    expect(() =>
      readDraft({ ...comparison, conditions: uneven as typeof comparison.conditions }),
    ).toThrow(/same number of settings/)
    expect(() => readDraft({ ...comparison, conditions: [] })).toThrow(/2 to 4 conditions/)
    expect(() => readDraft({ ...comparison, method: 'print(1)' })).toThrow(/LR_CONDITION/)
  })

  it('shows the agent its own scripts and the error when it must repair them', () => {
    const prompt = draftPrompt(fixtures.gaps[0], undefined, {
      problem: "NameError: name 'np' is not defined",
      scripts: 'method.py: np.zeros(3)',
    })
    expect(prompt).toContain("NameError: name 'np' is not defined")
    expect(prompt).toContain('np.zeros(3)')
  })

  it('asks for data that fits the gap, not for any small dataset', () => {
    const prompt = draftPrompt(fixtures.gaps[0], undefined)
    expect(prompt).not.toMatch(/Use a small public dataset/)
    expect(prompt).toMatch(/"cannot"/)
    expect(prompt).toMatch(/LR_SPLIT/)
  })
})
