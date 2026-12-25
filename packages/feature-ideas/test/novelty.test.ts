import type { Paper, PaperId, Passage, PassageId, Ports } from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { createFakeModel } from '@libre/core'
import type { LanguageModel } from 'ai'
import type { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { checkNovelty, fallbackQueries } from '../src/jobs/novelty'

const GAP = {
  kind: 'empty_cell' as const,
  description:
    'No paper has tested whether grokking happens under plain gradient descent with no regularization at all, on modular arithmetic, so it is not known whether weight decay is required.',
}
const paper = (n: number, title: string, abstract = ''): Paper => ({
  id: `pap_00000000-0000-4000-8000-00000000000${n}` as PaperId,
  title,
  year: 2023,
  authors: ['Andrey Gromov'],
  abstract,
  sources: ['arxiv'],
})
const gromov = paper(1, 'Grokking modular arithmetic')
const passage: Passage = {
  id: 'pas_00000000-0000-4000-8000-000000000001' as PassageId,
  paperId: gromov.id,
  text: 'We show that these networks exhibit grokking under vanilla gradient descent with the MSE loss function in the absence of any regular-\nization.',
  page: 1,
  bbox: null,
  kind: 'text',
  hiddenTextFlag: false,
}

const QUERIES = JSON.stringify({
  question: 'Does grokking happen without regularization?',
  queries: [
    'grokking without weight decay',
    'grokking vanilla gradient descent',
    'grokking regularization',
  ],
})
const answer = (matches: unknown[]) => JSON.stringify({ matches })

/** Ports whose searches are recorded, with no library and no papers online unless given. */
function ports(over: { library?: Passage[]; online?: Paper[]; failed?: boolean } = {}) {
  const asked = { library: [] as string[], online: [] as string[] }
  const vectors = async (texts: string[]) =>
    texts.map((t) => Float32Array.from(/grok/i.test(t) ? [1, 0] : [0, 1]))
  const all: Ports = createFakePorts({
    passages: {
      getPassage: async () => null,
      searchPassages: async ({ text }) => {
        asked.library.push(text)
        return (over.library ?? []).map((p) => ({ passage: p, score: 1 }))
      },
    },
    papers: {
      getPaper: async (id) => (id === gromov.id ? gromov : null),
      listPapers: async () => [],
    },
    search: {
      searchPapers: async () => over.online ?? [],
      searchReport: async ({ text }) => {
        asked.online.push(text)
        return over.failed
          ? {
              papers: [],
              searched: [],
              failed: [{ source: 'arxiv', message: 'arxiv answered HTTP 500' }],
            }
          : { papers: over.online ?? [], searched: ['arxiv', 'openalex'], failed: [] }
      },
    },
    embed: { embed: vectors },
  })
  return { asked, all }
}

const run = (p: Ports, script: string[] | LanguageModel) =>
  checkNovelty(
    { ports: p, signal: new AbortController().signal, step: () => {} },
    Array.isArray(script) ? createFakeModel(script) : script,
    GAP,
  )

describe('the novelty check', () => {
  it('finds the answer in the researcher’s own library, with the words that answer it', async () => {
    const { all, asked } = ports({ library: [passage] })
    const result = await run(all, [
      QUERIES,
      answer([
        {
          source: 'L1',
          answers: 'fully',
          quote:
            'exhibit grokking under vanilla gradient descent with the MSE loss function in the absence of any regularization',
          why: 'It already shows grokking without regularization.',
        },
      ]),
    ])
    expect(result.verdict).toBe('answered')
    expect(result.matches[0]).toMatchObject({
      title: 'Grokking modular arithmetic',
      where: 'library',
      passageId: passage.id,
    })
    expect(result.summary).toContain('Gromov 2023')
    // Short searches, never the paragraph.
    expect(asked.online).toEqual([
      'grokking without weight decay',
      'grokking vanilla gradient descent',
      'grokking regularization',
    ])
    expect(asked.library).toContain('Does grokking happen without regularization?')
    expect([...asked.library, ...asked.online]).not.toContain(GAP.description)
  })

  it('shows whole passages, and looks again inside the closest papers', async () => {
    const start: Passage = {
      ...passage,
      text: `${'Setup and earlier work. '.repeat(35)}THE ANSWER.`,
    }
    const deeper: Passage = {
      ...passage,
      id: 'pas_00000000-0000-4000-8000-000000000002' as PassageId,
      text: 'Each plot scans 17 data fractions and 19 noise levels.',
      page: 13,
    }
    const { all } = ports()
    const inside: unknown[] = []
    all.passages.searchPassages = async ({ text, paperIds }) => {
      if (!paperIds) return [{ passage: start, score: 1 }]
      inside.push([text, paperIds])
      return [start, deeper].map((p) => ({ passage: p, score: 1 }))
    }
    const model = createFakeModel([QUERIES, answer([])]) as MockLanguageModelV4
    const result = await run(all, model)
    expect(inside).toEqual([['Does grokking happen without regularization?', [gromov.id]]])
    const prompt = JSON.stringify(model.doGenerateCalls[1]?.prompt)
    expect(prompt).toContain('THE ANSWER')
    expect(prompt).toContain('17 data fractions')
    expect(result.library).toBe(2)
  })

  it('accepts a quote from another passage of the same paper, and points to that one', async () => {
    const table: Passage = {
      ...passage,
      id: 'pas_00000000-0000-4000-8000-000000000003' as PassageId,
      text: 'Table 9 crosses the curriculum with three weight decays.',
      page: 9,
    }
    const { all } = ports({ library: [passage, table] })
    const quote = 'crosses the curriculum with three weight decays'
    const result = await run(all, [
      QUERIES,
      answer([{ source: 'L1', answers: 'fully', quote, why: 'x' }]),
    ])
    expect(result.verdict).toBe('answered')
    expect(result.matches[0]?.passageId).toBe(table.id)
  })

  it('does not take the model’s word when the quote is not in the source', async () => {
    const { all } = ports({ library: [passage] })
    const result = await run(all, [
      QUERIES,
      answer([
        { source: 'L1', answers: 'fully', quote: 'we solved this completely in 2019', why: 'x' },
      ]),
    ])
    expect(result.verdict).toBe('partly')
    expect(result.summary).toMatch(/by hand/)
  })

  it('says "not checked", never "new", when every search failed', async () => {
    const { all } = ports({ failed: true })
    const result = await run(all, [QUERIES])
    expect(result.verdict).toBe('not_checked')
    expect(result.summary).toMatch(/not checked/i)
    expect(result.online.failed).toEqual([{ source: 'arxiv', message: 'arxiv answered HTTP 500' }])
  })

  it('says "not checked" when the papers found are about something else', async () => {
    const { all } = ports({
      online: [
        paper(2, 'Solar power in Rwanda', 'Energy.'),
        paper(3, 'Breast cancer risk', 'Health.'),
      ],
    })
    const result = await run(all, [QUERIES])
    expect(result.verdict).toBe('not_checked')
    expect(result.summary).toMatch(/about this subject/)
  })

  it('says "not checked" when the model cannot judge the papers', async () => {
    const { all } = ports({ library: [passage] })
    const result = await run(all, [QUERIES, 'no json', 'still no json'])
    expect(result.verdict).toBe('not_checked')
  })

  it('reports what it compared when nothing matches, and that this is no proof', async () => {
    const { all } = ports({
      library: [passage],
      online: [paper(4, 'Grokking in transformers', 'Grokking.')],
    })
    const result = await run(all, [QUERIES, answer([{ source: 'L1', answers: 'no' }]), answer([])])
    expect(result.verdict).toBe('not_found')
    expect(result.summary).toMatch(/1 passage .*1 paper/)
    expect(result.summary).toMatch(/not proof/)
  })

  it('always looks inside the papers the gap itself cites', async () => {
    const cited: Passage = { ...passage, text: 'We scan the weight decay from 0 to 10.' }
    const { all } = ports()
    const inside: unknown[] = []
    all.passages.getPassage = async () => cited
    all.passages.searchPassages = async ({ paperIds }) => {
      if (!paperIds) return []
      inside.push(paperIds)
      return [{ passage: cited, score: 1 }]
    }
    const model = createFakeModel([QUERIES, answer([])]) as MockLanguageModelV4
    await checkNovelty(
      { ports: all, signal: new AbortController().signal, step: () => {} },
      model,
      { ...GAP, evidence: [passage.id] },
    )
    expect(inside).toEqual([[gromov.id]])
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain('from 0 to 10')
  })

  it('compares the library and the papers online apart, so one failure leaves the other', async () => {
    const online = [paper(4, 'Grokking without decay', 'Grokking needs no weight decay at all.')]
    const { all } = ports({ library: [passage], online })
    const found = await run(all, [
      QUERIES,
      'no json',
      'still no json',
      answer([
        {
          source: 'W1',
          answers: 'fully',
          quote: 'Grokking needs no weight decay at all',
          why: 'x',
        },
      ]),
    ])
    expect(found.verdict).toBe('answered')
    expect(found.matches[0]?.where).toBe('online')

    // Nothing found, but one half was never compared: that is not "not found".
    const half = await run(all, [QUERIES, 'no json', 'still no json', answer([])])
    expect(half.verdict).toBe('not_checked')
    expect(half.summary).toMatch(/your library.*did not have the expected shape|not valid JSON/)
  })

  it.each([
    ['one match without a list', (m: unknown) => m],
    ['a bare list', (m: unknown) => [m]],
    ['another name for the list', (m: unknown) => ({ results: [m] })],
    ['a list one level down', (m: unknown) => ({ answer: { matches: [m] } })],
  ])('reads an answer written as %s', async (_name, shape) => {
    const { all } = ports({ library: [passage] })
    const quote = 'exhibit grokking under vanilla gradient descent with the MSE loss function'
    const match = { source: 'L1', answers: 'fully', quote, why: 'x' }
    const model = createFakeModel([QUERIES, JSON.stringify(shape(match))]) as MockLanguageModelV4
    expect((await run(all, model)).verdict).toBe('answered')
    // The model is still told which shape is wanted.
    expect(JSON.stringify(model.doGenerateCalls[1]?.responseFormat)).toContain('"matches"')
  })

  it('still searches with a few key words when the model writes no queries', async () => {
    const { all, asked } = ports({ library: [passage] })
    await run(all, ['nope', 'nope', answer([])])
    expect(asked.online.length).toBeGreaterThan(0)
    expect(asked.online.every((q) => q.split(' ').length <= 8)).toBe(true)
    expect(fallbackQueries(GAP.description)[0]).toContain('grokking')
  })
})
