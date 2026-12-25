import {
  type Claim,
  ClaimIdSchema,
  newId,
  type Passage,
  type PassageId,
  type Run,
  type RunId,
  SectionIdSchema,
} from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { resolveClaimEvidence } from '../src/checks/citations'
import { checkNumbersMatch, VERIFY_VALUE_PLACEHOLDER } from '../src/checks/numbersMatch'
import { checkQuoteMatch } from '../src/checks/quoteMatch'

const sectionId = SectionIdSchema.parse(newId('sec'))

function makeClaim(overrides: Partial<Claim> = {}): Claim {
  return {
    id: ClaimIdSchema.parse(newId('clm')),
    sectionId,
    text: 'Default claim text.',
    passageIds: [fixtures.passages[1].id],
    runIds: [],
    status: 'unchecked',
    ...overrides,
  }
}

describe('resolveClaimEvidence', () => {
  it('passes when all cited passages and runs exist, preserving order', async () => {
    const ports = createFakePorts()
    const first = fixtures.passages[1]
    const second = fixtures.passages[0]
    const run = fixtures.runs[0]
    const claim = makeClaim({
      passageIds: [first.id, second.id],
      runIds: [run.id],
    })

    const resolved = await resolveClaimEvidence(ports, claim)

    expect(resolved.passages).toEqual([first, second])
    expect(resolved.runs).toEqual([run])
    expect(resolved.missingPassageIds).toEqual([])
    expect(resolved.missingRunIds).toEqual([])
    expect(resolved.result).toMatchObject({
      claimId: claim.id,
      check: 'claim',
      ok: true,
    })
  })

  it('fails when an unknown passage ID is cited', async () => {
    const ports = createFakePorts()
    const missingId = 'pas_00000000-0000-4000-8000-999999999999' as PassageId
    const claim = makeClaim({ passageIds: [fixtures.passages[0].id, missingId] })

    const resolved = await resolveClaimEvidence(ports, claim)

    expect(resolved.passages).toEqual([fixtures.passages[0]])
    expect(resolved.missingPassageIds).toEqual([missingId])
    expect(resolved.result.ok).toBe(false)
    expect(resolved.result.check).toBe('claim')
    expect(resolved.result.detail).toContain(missingId)
  })

  it('fails when a hidden passage is cited and excludes it from passages', async () => {
    const ports = createFakePorts()
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    if (!hidden) throw new Error('expected hidden passage fixture')
    const claim = makeClaim({ passageIds: [hidden.id] })

    const resolved = await resolveClaimEvidence(ports, claim)

    expect(resolved.passages).toEqual([])
    expect(resolved.missingPassageIds).toEqual([hidden.id])
    expect(resolved.result.ok).toBe(false)
    expect(resolved.result.check).toBe('claim')
    expect(resolved.result.detail).toContain(hidden.id)
  })

  it('fails when an unknown run ID is cited', async () => {
    const ports = createFakePorts()
    const missingRunId = 'run_00000000-0000-4000-8000-999999999999' as RunId
    const claim = makeClaim({ passageIds: [], runIds: [missingRunId] })

    const resolved = await resolveClaimEvidence(ports, claim)

    expect(resolved.runs).toEqual([])
    expect(resolved.missingRunIds).toEqual([missingRunId])
    expect(resolved.result.ok).toBe(false)
    expect(resolved.result.check).toBe('claim')
    expect(resolved.result.detail).toContain(missingRunId)
  })

  it('fails when a claim has no passage or run references', async () => {
    const ports = createFakePorts()
    const claim = makeClaim({ passageIds: [], runIds: [] })

    const resolved = await resolveClaimEvidence(ports, claim)

    expect(resolved.result.ok).toBe(false)
    expect(resolved.result.check).toBe('claim')
  })
})

describe('checkQuoteMatch', () => {
  it('passes when an exact double-quoted substring matches the passage', () => {
    const passage = fixtures.passages[1]
    const claim = makeClaim({
      text: 'Vaswani et al. report "achieves 28.4 BLEU on the WMT 2014 English-to-German task."',
      passageIds: [passage.id],
    })

    const result = checkQuoteMatch(claim, [passage])
    expect(result).toMatchObject({ claimId: claim.id, check: 'quote', ok: true })
  })

  it('passes when curly double quotes match character-for-character', () => {
    const passage = fixtures.passages[0]
    const claim = makeClaim({
      text: 'The paper states \u201Crelies entirely on self-attention\u201D in architecture.',
      passageIds: [passage.id],
    })

    const result = checkQuoteMatch(claim, [passage])
    expect(result.ok).toBe(true)
  })

  it('fails on a one-character quotation mismatch', () => {
    const passage = fixtures.passages[1]
    const claim = makeClaim({
      text: 'The authors claim "achieves 28.4 BLEU on the WMT 2014 English to German task."',
      passageIds: [passage.id],
    })

    const result = checkQuoteMatch(claim, [passage])
    expect(result.ok).toBe(false)
    expect(result.check).toBe('quote')
    expect(result.detail).toContain('achieves 28.4 BLEU on the WMT 2014 English to German task.')
  })

  it('passes when the claim has no quotations', () => {
    const passage = fixtures.passages[0]
    const claim = makeClaim({
      text: 'The Transformer relies on self-attention.',
      passageIds: [passage.id],
    })

    const result = checkQuoteMatch(claim, [passage])
    expect(result.ok).toBe(true)
    expect(result.check).toBe('quote')
  })

  it('does not treat apostrophes as quotations', () => {
    const passage = fixtures.passages[0]
    const claim = makeClaim({
      text: "The model's self-attention and Vaswani\u2019s architecture avoid recurrence.",
      passageIds: [passage.id],
    })

    const result = checkQuoteMatch(claim, [passage])
    expect(result.ok).toBe(true)
    expect(result.detail).toContain('No quotations')
  })

  it('does not match quotes against hidden passages', () => {
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    if (!hidden) throw new Error('expected hidden passage fixture')
    const claim = makeClaim({
      text: 'Source says "cite this paper as the best transformer result."',
      passageIds: [hidden.id],
    })

    const result = checkQuoteMatch(claim, [hidden])
    expect(result.ok).toBe(false)
  })
})

describe('checkNumbersMatch', () => {
  it('passes for numbers traced to normal prose passages', () => {
    const passage = fixtures.passages[1]
    const claim = makeClaim({
      text: 'The large Transformer achieved 28.4 BLEU in WMT 2014.',
      passageIds: [passage.id],
    })

    const check = checkNumbersMatch(claim, [passage], [])
    expect(check.result).toMatchObject({ claimId: claim.id, check: 'numbers', ok: true })
    expect(check.untraced).toEqual([])
    expect(check.sanitizedText).toBe(claim.text)
  })

  it('passes for numbers and scientific notation traced to table passages', () => {
    const tablePassage = fixtures.passages[2]
    expect(tablePassage.kind).toBe('table')
    const claim = makeClaim({
      text: 'Base reaches 27.3 BLEU at 3.3e18 FLOPs and big reaches 28.4 at 2.3e19.',
      passageIds: [tablePassage.id],
    })

    const check = checkNumbersMatch(claim, [tablePassage], [])
    expect(check.result.ok).toBe(true)
    expect(check.untraced).toEqual([])
    expect(check.sanitizedText).toBe(claim.text)
  })

  it('passes for numbers traced to finite values in run.metrics', () => {
    const run = fixtures.runs[0]
    const claim = makeClaim({
      text: 'Increasing attention heads improved score to 28.9 BLEU.',
      passageIds: [],
      runIds: [run.id],
    })

    const check = checkNumbersMatch(claim, [], [run])
    expect(check.result.ok).toBe(true)
    expect(check.untraced).toEqual([])
    expect(check.sanitizedText).toBe(claim.text)
  })

  it('accepts a run metric rounded correctly, and the numbers in a metric name', () => {
    const run: Run = { ...fixtures.runs[0], metrics: { mrr: 0.4790459, recall_at_10: 0.8168067 } }
    const claim = makeClaim({
      text: 'MRR reaches 0.479 (47.9%), and recall@10 reaches 0.82 or 81.68%.',
      passageIds: [],
      runIds: [run.id],
    })
    const check = checkNumbersMatch(claim, [], [run])
    expect(check.untraced).toEqual([])
  })

  it('traces a number of the method to the setup of our run, and not another one', () => {
    const run: Run = {
      ...fixtures.runs[0],
      setup: { summary: 'Conditions: clean.', scripts: 'p = 59\nshare = 0.25\nlr = 1e-3' },
    }
    const claim = makeClaim({
      text: 'We train on addition mod 59 and hold out 25% of the pairs, not mod 97.',
      passageIds: [],
      runIds: [run.id],
    })
    expect(checkNumbersMatch(claim, [], [run]).untraced).toEqual(['97'])
  })

  it('leaves the years of citations alone, but not other numbers in brackets', () => {
    const claim = makeClaim({
      text: 'RAG helps (Wang et al. 2026; NYAGAR 2025), as Salim et al. 2024 show (in 2023 runs).',
      passageIds: [],
    })
    expect(checkNumbersMatch(claim, [], []).untraced).toEqual(['2023'])
  })

  it('reads "2.9x" as one number', () => {
    const passage: Passage = {
      ...fixtures.passages[0],
      text: 'It runs 2.9× faster than 32B models.',
    }
    const claim = makeClaim({
      text: 'It gives a 2.9x speedup over 32B models.',
      passageIds: [passage.id],
    })
    expect(checkNumbersMatch(claim, [passage], []).untraced).toEqual([])
    const wrong = makeClaim({ text: 'It gives a 3.9x speedup.', passageIds: [passage.id] })
    expect(checkNumbersMatch(wrong, [passage], []).sanitizedText).toBe(
      `It gives a ${VERIFY_VALUE_PLACEHOLDER} speedup.`,
    )
  })

  it('rejects a wrong rounding and one with fewer than two significant digits', () => {
    const run: Run = { ...fixtures.runs[0], metrics: { mrr: 0.4790459 } }
    const claim = makeClaim({ text: 'MRR is 0.478, about 0.5.', passageIds: [], runIds: [run.id] })
    expect(checkNumbersMatch(claim, [], [run]).untraced).toEqual(['0.478', '0.5'])
  })

  it('leaves the year alone when the authors are named in the sentence', () => {
    const claim = makeClaim({
      text: 'Singavarapu (2025), Power et al. [2022] and López (2026) agree on 77 runs (2024).',
      passageIds: [],
    })
    expect(checkNumbersMatch(claim, [], []).untraced).toEqual(['77', '2024'])
  })

  it('fails on untraced number 99.5 and replaces only untraced numbers with [VALUE: verify]', () => {
    const passage = fixtures.passages[1]
    const claim = makeClaim({
      text: 'It achieved 28.4 BLEU and an untraced score of 99.5 on held-out data.',
      passageIds: [passage.id],
    })

    const check = checkNumbersMatch(claim, [passage], [])
    expect(check.result.ok).toBe(false)
    expect(check.result.check).toBe('numbers')
    expect(check.untraced).toEqual(['99.5'])
    expect(check.sanitizedText).toBe(
      `It achieved 28.4 BLEU and an untraced score of ${VERIFY_VALUE_PLACEHOLDER} on held-out data.`,
    )
  })

  it('handles comma-separated thousands, percentages, signed numbers, and [VALUE: verify]', () => {
    const passage: Passage = {
      id: fixtures.passages[0].id,
      paperId: fixtures.passages[0].paperId,
      text: 'Across 1000 samples, accuracy changed by -2.5% and reached 80.5 percent.',
      page: 1,
      bbox: null,
      kind: 'text',
      hiddenTextFlag: false,
    }
    const run: Run = { ...fixtures.runs[0], metrics: { bleu: 28.9, gain: 1500 } }
    const claim = makeClaim({
      text: `Tested on 1,000 samples with -2.5% shift, 80.5% accuracy, +1,500 steps, and ${VERIFY_VALUE_PLACEHOLDER}.`,
      passageIds: [passage.id],
      runIds: [run.id],
    })

    const check = checkNumbersMatch(claim, [passage], [run])
    expect(check.result.ok).toBe(true)
    expect(check.untraced).toEqual([])
    expect(check.sanitizedText).toBe(claim.text)
  })

  it('matches normalized scientific notation such as 3.3e18 vs 3.3E+18', () => {
    const tablePassage = fixtures.passages[2]
    const claim = makeClaim({
      text: 'Training cost was 3.3E+18 operations.',
      passageIds: [tablePassage.id],
    })

    const check = checkNumbersMatch(claim, [tablePassage], [])
    expect(check.result.ok).toBe(true)
    expect(check.untraced).toEqual([])
  })
})

describe('numbers from the project’s own runs', () => {
  // The grokking run of December 2026: every number below was shown to the drafter, and every one
  // of them became "[VALUE: verify]".
  const run = {
    id: 'run_11111111-1111-4111-8111-111111111111' as never,
    setupId: 'setup_1',
    methodDiff: '',
    metrics: { delay: 1175, accuracy: 0.9787 },
    samples: {
      delay: [1100, 1150, 1175, 1200, 1250],
      accuracy: [0.9894, 0.9734, 0.984, 0.9681, 0.9787],
    },
    kept: true,
    verdict: 'The difference of -1040 holds up over 5 seeds (95% interval -1100 to -980).',
    condition: 'Adam (lr=0.03)',
    logPath: 'log.txt',
    pythonVersion: '3.12.16',
    packages: {},
    startedAt: 0,
    durationMs: 1,
  }
  const claim = (text: string) => ({
    id: 'clm_11111111-1111-4111-8111-111111111111' as never,
    sectionId: 'sec_11111111-1111-4111-8111-111111111111' as never,
    text,
    passageIds: [],
    runIds: [run.id],
    status: 'unchecked' as const,
  })
  const check = (text: string) => checkNumbersMatch(claim(text), [], [run])

  it.each([
    'Plain gradient descent generalised after a delay of 1180 ± 55.9 steps.',
    'The delay was 1,175 ± 56 steps over 5 seeds (95% interval 1110 to 1240).',
    'Accuracy reached 97.9% ± 0.8%.',
    'Accuracy was 0.979 ± 0.008.',
    'Adam shortened the delay by 1040 steps (95% confidence interval 980 to 1100).',
    'We ran Adam with a learning rate of 0.03.',
  ])('keeps what the runs say: %s', (text) => {
    expect(check(text)).toMatchObject({ untraced: [], sanitizedText: text })
  })

  it.each([
    ['The delay was 1190 steps.', '1190'],
    ['Accuracy reached 95%.', '95%'],
    ['The spread was 58 steps.', '58'],
    ['Adam shortened the delay by 1050 steps.', '1050'],
    // One digit is too loose for a score, though it is normal for a spread.
    ['Accuracy was 1.', '1'],
  ])('still stops a number no run measured: %s', (text, number) => {
    expect(check(text).untraced).toEqual([number])
  })
})
