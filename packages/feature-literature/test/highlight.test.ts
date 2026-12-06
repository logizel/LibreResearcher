import { describe, expect, it } from 'vitest'
import { highlightBox } from '../src/pdf/highlight'

describe('highlightBox', () => {
  it('turns a bottom-left PDF box into top-left percentages', () => {
    expect(highlightBox([0, 400, 600, 800], [600, 800])).toEqual({
      left: '0%',
      top: '0%',
      width: '100%',
      height: '50%',
    })
    expect(highlightBox([60, 200, 120, 400], [600, 800])).toEqual({
      left: '10%',
      top: '50%',
      width: '10%',
      height: '25%',
    })
  })

  it('clamps a box that leaves the page', () => {
    expect(highlightBox([-10, -10, 700, 900], [600, 800])).toEqual({
      left: '0%',
      top: '0%',
      width: '100%',
      height: '100%',
    })
  })

  it('returns an empty box for a zero-size page', () => {
    expect(highlightBox([0, 0, 1, 1], [0, 0])).toEqual({
      left: '0%',
      top: '0%',
      width: '0%',
      height: '0%',
    })
  })
})
