import { describe, expect, it } from 'vitest'
import { readableCitations, shortCite } from '../src/cite'

const ID = 'pas_31fb170f-3295-4e90-b190-8734d5b0bd92'

describe('citations people can read', () => {
  it('names a paper by its first author and year', () => {
    expect(shortCite({ authors: ['Sarah Najm', 'Awab Karamanji'], year: 2026, title: 'T' })).toBe(
      'Najm et al. 2026',
    )
    expect(shortCite({ authors: ['Ada Lovelace'], year: 1843, title: 'T' })).toBe('Lovelace 1843')
  })

  it('turns labels and passage ids into papers, and drops ids nobody knows', () => {
    const cites: Record<string, string> = { E48: 'Mohamed et al. 2026', [ID]: 'Qi et al. 2026' }
    const of = (token: string) => cites[token]
    expect(readableCitations('LoRA and multimodal RAG were explored in E48 and [E40].', of)).toBe(
      'LoRA and multimodal RAG were explored in (Mohamed et al. 2026) and [E40].',
    )
    expect(readableCitations(`Wrong: ${ID} reports a full evaluation.`, of)).toBe(
      'Wrong: (Qi et al. 2026) reports a full evaluation.',
    )
    expect(readableCitations('As shown [pas_00000000-0000-4000-8000-000000000999].', of)).toBe(
      'As shown.',
    )
  })

  it('drops JSON that a model wrote into its text', () => {
    const cite = () => undefined
    const text = 'It does not transfer. supports\\": [\\"(Hung 2026)\\"], \\"attacks\\": 2}, {'
    expect(readableCitations(text, cite)).toBe('It does not transfer')
    expect(readableCitations('The data supports: a lower delay.', cite)).toBe(
      'The data supports: a lower delay.',
    )
  })
})
