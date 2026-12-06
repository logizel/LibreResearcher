import { describe, expect, it } from 'vitest'
import { flagsForStyles, isHiddenStyle } from '../src/processing/hidden'

describe('isHiddenStyle', () => {
  it('flags invisible rendering, white fill and tiny text', () => {
    expect(isHiddenStyle({ renderMode: 3, fontSize: 12 })).toBe(true)
    expect(isHiddenStyle({ renderMode: 7, fontSize: 12 })).toBe(true)
    expect(isHiddenStyle({ fillGray: 1, fontSize: 12 })).toBe(true)
    expect(isHiddenStyle({ fillRgb: [1, 1, 1], fontSize: 12 })).toBe(true)
    expect(isHiddenStyle({ fontSize: 2 })).toBe(true)
    expect(isHiddenStyle({ fillRgb: [0, 0, 0], fontSize: 12 })).toBe(false)
    expect(isHiddenStyle({ renderMode: 0, fillGray: 0, fontSize: 12 })).toBe(false)
  })
})

describe('flagsForStyles', () => {
  it('maps one flag per item when the counts match', () => {
    expect(
      flagsForStyles(
        [
          { fillRgb: [0, 0, 0], fontSize: 12 },
          { fillRgb: [1, 1, 1], fontSize: 12 },
        ],
        2,
      ),
    ).toEqual([false, true])
  })

  it('hides every item when styles cannot be matched and one is hidden', () => {
    expect(flagsForStyles([{ fillRgb: [1, 1, 1], fontSize: 12 }], 3)).toEqual([true, true, true])
  })

  it('returns null when styles cannot be matched and none is hidden', () => {
    expect(flagsForStyles([{ fillRgb: [0, 0, 0], fontSize: 12 }], 3)).toBeNull()
  })
})
