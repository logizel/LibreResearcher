import type { PassageId } from '@libre/contracts'
import { describe, expect, it } from 'vitest'
import { resolveCited } from '../src/jobs/chat'

const a = 'pas_0b6c3c4e-1111-4222-8333-444455556666' as PassageId
const b = 'pas_0b6c9999-1111-4222-8333-444455556666' as PassageId

describe('resolveCited', () => {
  it('keeps exact ids, also in brackets, and drops ids it was not shown', () => {
    expect(resolveCited([a, `[${b}]`, 'pas_made-up'], [a, b])).toEqual([a, b])
  })

  it('accepts the start of one shown id, but never guesses between two', () => {
    // A model that stops copying early still cites the right passage.
    expect(resolveCited(['pas_0b6c3c4e-1111'], [a, b])).toEqual([a])
    // "0b6c" starts both ids, and is too short anyway.
    expect(resolveCited(['pas_0b6c'], [a, b])).toEqual([])
  })

  it('cites each passage once', () => {
    expect(resolveCited([a, a, ` ${a} `], [a])).toEqual([a])
  })
})

describe('passage labels', () => {
  it('maps short labels back to passage ids, in the list and in the text', async () => {
    const { labelPassages, unlabel } = await import('../src/jobs/chat')
    const passage = (id: PassageId) => ({
      id,
      paperId: 'pap_1' as never,
      text: 't',
      page: 1,
      bbox: null,
      kind: 'text' as const,
      hiddenTextFlag: false,
    })
    const { labelled, labels } = labelPassages([passage(a), passage(b)])
    expect(labelled.map((p) => p.id)).toEqual(['P1', 'P2'])
    expect(resolveCited(['P2', '[p1]', 'P9'], [a, b], labels)).toEqual([b, a])
    expect(unlabel('Swahili [P1]. Both [P1, P2]. Year (2021) [P9].', labels)).toBe(
      `Swahili [${a}]. Both [${a}, ${b}]. Year (2021) [P9].`,
    )
  })
})
