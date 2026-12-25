import { describe, expect, it } from 'vitest'
import { quoteIsIn } from '../src'

const TEXT =
  'We show that these networks exhibit grokking under vanilla gradient descent with the MSE loss function in the absence of any regular-\nization.'

describe('quoteIsIn', () => {
  it('ignores line breaks, hyphenation, case and cut-out parts, but not other words', () => {
    expect(quoteIsIn('in the absence of any regularization', TEXT)).toBe(true)
    expect(
      quoteIsIn('Networks exhibit grokking … in the absence of any regularization.', TEXT),
    ).toBe(true)
    expect(quoteIsIn('in the presence of any regularization', TEXT)).toBe(false)
    expect(quoteIsIn('grokking', TEXT)).toBe(false)
    expect(quoteIsIn('', TEXT)).toBe(false)
  })
})
