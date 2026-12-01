import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { assembleContext } from '../src/index'

describe('assembleContext', () => {
  it('builds stable sections with passage ids and leaves out hidden passages', () => {
    const [p1, p2] = fixtures.passages
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    if (!hidden) throw new Error('fixtures need a hidden passage')

    const text = assembleContext({
      brief: {
        summary: 'Efficient attention',
        inclusionCriteria: ['transformers'],
        exclusionCriteria: ['vision'],
      },
      inputs: { question: 'Which attention variants scale?' },
      passages: [p1, hidden, p2],
    })

    expect(text.indexOf('## Brief')).toBe(0)
    expect(text.indexOf('## Brief')).toBeLessThan(text.indexOf('## Inputs'))
    expect(text.indexOf('## Inputs')).toBeLessThan(text.indexOf('## Passages'))
    expect(text).toContain('Efficient attention')
    expect(text).toContain('Which attention variants scale?')
    expect(text).toContain(`[${p1.id}] ${p1.text}`)
    expect(text).toContain(`[${p2.id}] ${p2.text}`)
    expect(text).not.toContain(hidden.id)
    expect(text).not.toContain(hidden.text)
  })

  it('omits sections that were not given', () => {
    const text = assembleContext({ inputs: 'plain text input' })
    expect(text).toBe('## Inputs\nplain text input')
  })
})
