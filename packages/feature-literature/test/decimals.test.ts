import { describe, expect, it } from 'vitest'
import { joinSpacedDecimals, putBackDecimals } from '../src/processing/decimals'
import { parseDoclingJson } from '../src/processing/docling'

// Every line below is from the grokking papers, where Docling moved the point of a decimal in a
// formula behind its digits: 6,734 numbers in 80 papers.
describe('putBackDecimals', () => {
  it.each([
    ['trained at β = 0 0025 . , a small', 'trained at β = 0.0025, a small'],
    ['0 99860 . ± 0 00007 . , con', '0.99860 ± 0.00007, con'],
    ['achieves > 99 95% . test accuracy', 'achieves > 99.95% test accuracy'],
    ['reaches 0 95 . . The', 'reaches 0.95. The'],
    ['1 5 . × 10 -6 and 1 4 . × 10 -5', '1.5 × 10 -6 and 1.4 × 10 -5'],
    ['varies more ( -0 28 . to -0 75 . )', 'varies more ( -0.28 to -0.75 )'],
    ['clamp at 𝑝 = 59 , 𝛼 = 0 40 . , 𝜆 = 1', 'clamp at 𝑝 = 59 , 𝛼 = 0.40, 𝜆 = 1'],
    // Several numbers in a row, with their points after the last one.
    ['0 0160, 0 0167, 0 0160 . . . |', '0.0160, 0.0167, 0.0160 |'],
    ['0 85 . , 1 00 1 15 . , . , 1 30 .', '0.85, 1.00, 1.15, 1.30'],
    // The comma of a thousand moves the same way.
    ['regularization is 2209 94 . , which', 'regularization is 2209.94, which'],
    ['a generous 30 000 , -step budget', 'a generous 30,000 -step budget'],
  ])('reads %s', (broken, right) => {
    expect(putBackDecimals(broken)).toBe(right)
  })

  it.each([
    'We train for 5000 steps on 97 classes.',
    'Table 3 shows 12 runs, 40 of 50 grok.',
    'N (0 , 1 / √ w )',
    'accuracy is 0.95 . Then',
    'seeds 1 2 3 , each',
    // A list whose commas moved, and the square of a norm: neither is one number.
    'primes { 7 11 31 123 , , , }',
    '∥ δ t ∥ 2 2 . (412)',
  ])('leaves %s alone', (text) => {
    expect(putBackDecimals(text)).toBe(text)
  })

  it('is used for the text and the tables that Docling reads', () => {
    const passages = parseDoclingJson(
      JSON.stringify({
        texts: [{ label: 'text', text: 'trained at β = 0 0025 . ', prov: [{ page_no: 1 }] }],
        tables: [
          {
            prov: [{ page_no: 1 }],
            data: {
              table_cells: [
                { text: 'neuron', start_row_offset_idx: 0, start_col_offset_idx: 0 },
                { text: '0 976 .', start_row_offset_idx: 0, start_col_offset_idx: 1 },
              ],
            },
          },
        ],
      }),
    )
    expect(passages.map((p) => p.text)).toEqual(['trained at β = 0.0025', 'neuron | 0.976'])
  })
})

describe('joinSpacedDecimals', () => {
  it('joins the decimals that PDF.js reads as three pieces', () => {
    expect(joinSpacedDecimals('0 . 99 ± 0 . 02 0 . 63')).toBe('0.99 ± 0.02 0.63')
    expect(joinSpacedDecimals('0 . 0 0 . 2 0 . 4')).toBe('0.0 0.2 0.4')
    expect(joinSpacedDecimals('at step 10 5 . Keeping it')).toBe('at step 10 5 . Keeping it')
  })
})
