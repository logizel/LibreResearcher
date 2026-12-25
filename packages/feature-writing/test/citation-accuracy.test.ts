import {
  type Claim,
  ClaimIdSchema,
  type ModelRegistry,
  newId,
  type Paper,
  type Passage,
  SectionIdSchema,
} from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { createFakeModel } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { runClaimChecker } from '../src/checks/claimChecker'
import { checkPaper } from '../src/checks/doi'
import { checkNumbersMatch, VERIFY_VALUE_PLACEHOLDER } from '../src/checks/numbersMatch'
import { proseCheck } from '../src/checks/prose'
import { checkQuoteMatch } from '../src/checks/quoteMatch'
import { claimsCheck } from '../src/jobs/finalChecks'

// The citation-accuracy suite. CI runs it on its own (see .github/workflows/ci.yml), so a change
// that lets a made-up quote, number, verdict or reference through fails the build by name.
// Every case is a small, fixed example with the answer the checks must give.

const sectionId = SectionIdSchema.parse(newId('sec'))
const claim = (text: string, passages: Passage[] = []): Claim => ({
  id: ClaimIdSchema.parse(newId('clm')),
  sectionId,
  text,
  passageIds: passages.map((p) => p.id),
  runIds: [],
  status: 'unchecked',
})

const bleu = fixtures.passages[1] as Passage // "... achieves 28.4 BLEU on the WMT 2014 English-to-German task."
const hidden: Passage = { ...bleu, hiddenTextFlag: true }
const run = fixtures.runs[0] // bleu = 28.9

const QUOTES: { name: string; text: string; passages: Passage[]; ok: boolean }[] = [
  {
    name: 'exact quote',
    text: `They report "achieves 28.4 BLEU on the WMT 2014".`,
    passages: [bleu],
    ok: true,
  },
  { name: 'curly quotes', text: `They report “achieves 28.4 BLEU”.`, passages: [bleu], ok: true },
  {
    name: 'changed number in quote',
    text: `They report "achieves 29.4 BLEU".`,
    passages: [bleu],
    ok: false,
  },
  {
    name: 'changed word in quote',
    text: `They report "reaches 28.4 BLEU".`,
    passages: [bleu],
    ok: false,
  },
  {
    name: 'quote from a hidden passage',
    text: `"achieves 28.4 BLEU"`,
    passages: [hidden],
    ok: false,
  },
  { name: 'quote with no source', text: `"achieves 28.4 BLEU"`, passages: [], ok: false },
  { name: 'no quote at all', text: 'The model does well.', passages: [bleu], ok: true },
]

const NUMBERS: {
  name: string
  text: string
  passages: Passage[]
  runs: typeof fixtures.runs
  ok: boolean
}[] = [
  {
    name: 'number in the passage',
    text: 'It reaches 28.4 BLEU.',
    passages: [bleu],
    runs: [],
    ok: true,
  },
  { name: 'year in the passage', text: 'The 2014 task.', passages: [bleu], runs: [], ok: true },
  {
    name: 'number from a run',
    text: 'Our run reaches 28.9 BLEU.',
    passages: [],
    runs: run ? [run] : [],
    ok: true,
  },
  { name: 'rounded number', text: 'It reaches 28 BLEU.', passages: [bleu], runs: [], ok: false },
  { name: 'made-up number', text: 'It reaches 31.2 BLEU.', passages: [bleu], runs: [], ok: false },
  {
    name: 'number from a hidden passage',
    text: 'It reaches 28.4 BLEU.',
    passages: [hidden],
    runs: [],
    ok: false,
  },
  { name: 'number with no source', text: 'It improves by 12%.', passages: [], runs: [], ok: false },
]

describe('citation accuracy: quotes match their source word for word', () => {
  for (const c of QUOTES) {
    it(c.name, () => {
      expect(checkQuoteMatch(claim(c.text, c.passages), c.passages).ok).toBe(c.ok)
    })
  }
})

describe('citation accuracy: every number traces to a passage or a run', () => {
  for (const c of NUMBERS) {
    it(c.name, () => {
      const result = checkNumbersMatch(claim(c.text, c.passages), c.passages, c.runs)
      expect(result.result.ok).toBe(c.ok)
      if (!c.ok) expect(result.sanitizedText).toContain(VERIFY_VALUE_PLACEHOLDER)
    })
  }
})

describe('citation accuracy: a claim is supported only when two model families agree', () => {
  const two = (a: boolean, b: boolean): ModelRegistry => ({
    forAgent: () => [
      {
        ref: { providerId: 'openai', modelId: 'a' },
        model: createFakeModel([JSON.stringify({ supports: a, rationale: 'a' })]),
      },
      {
        ref: { providerId: 'anthropic', modelId: 'b' },
        model: createFakeModel([JSON.stringify({ supports: b, rationale: 'b' })]),
      },
    ],
  })
  const c = claim('The model reaches 28.4 BLEU.', [bleu])

  it.each([
    [true, true, 'supported'],
    [true, false, 'unsure'],
    [false, false, 'failed'],
  ] as const)('verdicts %s and %s give %s', async (a, b, expected) => {
    const result = await runClaimChecker({ claim: c, passages: [bleu], models: two(a, b) })
    expect(result.verdictStatus).toBe(expected)
  })

  it('is never supported by a hidden passage alone', async () => {
    const result = await runClaimChecker({ claim: c, passages: [hidden], models: two(true, true) })
    expect(result.verdictStatus).not.toBe('supported')
  })

  it('is never supported by a single model', async () => {
    const one: ModelRegistry = {
      forAgent: () => [
        {
          ref: { providerId: 'openai', modelId: 'a' },
          model: createFakeModel([JSON.stringify({ supports: true, rationale: 'a' })]),
        },
      ],
    }
    const result = await runClaimChecker({ claim: c, passages: [bleu], models: one })
    expect(result.verdictStatus).toBe('unsure')
  })
})

describe('citation accuracy: no statement of fact passes without a source', () => {
  const doc = (text: string) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  })
  const answers = (...needs: string[]): ModelRegistry => {
    const models = needs.map((answer, i) => ({
      ref: { providerId: `p${i}`, modelId: 'm' },
      model: createFakeModel([answer]),
    }))
    return { forAgent: () => models }
  }
  const none = '{"needsSource": []}'
  const one = '{"needsSource": [1]}'
  const cases = [
    { name: 'made-up finding', text: 'Qubits beat every ASIC.', models: [one, one], ok: false },
    { name: 'one model is enough', text: 'Qubits beat ASICs.', models: [none, one], ok: false },
    { name: 'made-up number', text: 'We are 94% accurate.', models: [none, none], ok: false },
    { name: 'plan of the paper', text: 'We first ask why.', models: [none, none], ok: true },
  ]
  for (const c of cases) {
    it(c.name, async () => {
      const result = await proseCheck({
        sections: [{ title: 'Introduction', doc: doc(c.text) }],
        models: answers(...c.models),
        accepted: new Map(),
        runs: async () => [],
      })
      expect(result.ok).toBe(c.ok)
    })
  }

  it('a paper without a single claim', () => {
    expect(claimsCheck([]).ok).toBe(false)
  })
})

describe('citation accuracy: references exist and match their DOI', () => {
  const ref = (over: Partial<Paper>): Paper => ({
    id: 'pap_00000000-0000-4000-8000-000000000001' as never,
    title: 'Attention Is All You Need',
    year: 2017,
    authors: ['Ashish Vaswani'],
    sources: [],
    ...over,
  })
  const crossref = (title: string, year: number) =>
    (async (url: string) =>
      url.includes('/works/')
        ? Response.json({ message: { title: [title], issued: { 'date-parts': [[year]] } } })
        : Response.json({ message: { items: [] } })) as unknown as typeof fetch

  it.each([
    ['the right DOI', ref({ doi: '10.1/a' }), crossref('Attention Is All You Need', 2017), true],
    [
      'a DOI of another paper',
      ref({ doi: '10.1/a' }),
      crossref('Deep Residual Learning', 2016),
      false,
    ],
    [
      'a year that is off by more than one',
      ref({ doi: '10.1/a' }),
      crossref('Attention Is All You Need', 2010),
      false,
    ],
    ['no DOI and not found', ref({}), crossref('', 0), false],
  ] as const)('%s', async (_name, paper, fetch, ok) => {
    expect((await checkPaper(paper, { fetch })).ok).toBe(ok)
  })

  // A report on GitHub or a thesis has no DOI and is in no index. The app read its PDF, though.
  it.each([
    ['its PDF starts with the title', 'Attention is all  you need Ashish Vaswani, Google', true],
    ['its PDF is another paper', 'Deep Residual Learning for Image Recognition', false],
    ['no PDF was read', null, false],
  ] as const)('a paper that no index knows: %s', async (_name, page, ok) => {
    const verdict = await checkPaper(ref({}), {
      fetch: crossref('', 0),
      firstPage: async () => page,
    })
    expect(verdict.ok).toBe(ok)
    if (verdict.ok) expect(verdict.note).toMatch(/no DOI.*first page of its PDF/)
  })
})
