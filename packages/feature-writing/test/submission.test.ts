import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AuditEntry, Paper } from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { checkPaper, doiCheck, titlesMatch } from '../src/checks/doi'
import { sharedShingle, similarityCheck, withoutQuotes } from '../src/checks/similarity'
import { venueCheck } from '../src/checks/venueRules'
import { docFromBlocks, docText, docToMarkdown } from '../src/doc'
import { bibEscape, citeKeys, toBibtex, toCslJson } from '../src/export/bibtex'
import { ensureCsl } from '../src/export/tools'
import { manuscriptMarkdown } from '../src/jobs/export'
import { fromZotero, toZotero } from '../src/jobs/zotero'
import { aiStatementText, methodologyText } from '../src/statements'
import { presetForVenue, VENUE_PRESETS, type VenueProfile } from '../src/venues'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const paper = (over: Partial<Paper> = {}): Paper => ({
  id: 'pap_00000000-0000-4000-8000-000000000001' as never,
  title: 'Attention Is All You Need',
  year: 2017,
  authors: ['Ashish Vaswani'],
  sources: [],
  ...over,
})

describe('DOI check', () => {
  it('matches titles regardless of case, punctuation and subtitles', () => {
    expect(titlesMatch('Attention is all you need.', 'ATTENTION IS ALL YOU NEED')).toBe(true)
    expect(titlesMatch('BERT: Pre-training of Deep Bidirectional Transformers', 'BERT')).toBe(false)
    expect(
      titlesMatch(
        'Scaling Laws for Neural Language Models',
        'Scaling laws for neural language models: a study',
      ),
    ).toBe(true)
  })

  it('passes a DOI with the same title and year, and fails one for another paper', async () => {
    const answer = (title: string, year: number) =>
      (async () =>
        json({
          message: { title: [title], issued: { 'date-parts': [[year]] } },
        })) as unknown as typeof fetch
    expect(
      await checkPaper(paper({ doi: '10.1/x' }), {
        fetch: answer('Attention Is All You Need', 2017),
      }),
    ).toEqual({ ok: true })
    const wrong = await checkPaper(paper({ doi: '10.1/x' }), {
      fetch: answer('A different paper', 2017),
    })
    expect(wrong.ok).toBe(false)
    const year = await checkPaper(paper({ doi: '10.1/x' }), {
      fetch: answer('Attention Is All You Need', 2012),
    })
    expect(year.ok).toBe(false)
  })

  it('fails a DOI that does not exist anywhere, and passes an arXiv paper without one', async () => {
    const missing = (async () => json({}, 404)) as unknown as typeof fetch
    expect((await checkPaper(paper({ doi: '10.1/nope' }), { fetch: missing })).ok).toBe(false)
    const none = (async () => json({ message: { items: [] } })) as unknown as typeof fetch
    expect(await checkPaper(paper({ arxivId: '1706.03762' }), { fetch: none })).toMatchObject({
      ok: true,
    })
    expect((await checkPaper(paper(), { fetch: none })).ok).toBe(false)
  })

  it('fails the whole check when Crossref cannot be reached', async () => {
    const down = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    const result = await doiCheck([paper({ doi: '10.1/x' })], { fetch: down })
    expect(result.ok).toBe(false)
    expect(result.items[0]).toMatch(/could not be checked \(offline\)/)
  })
})

describe('similarity check', () => {
  const ports = createFakePorts()
  const copied = fixtures.passages[1]?.text as string

  it('ignores quoted text and finds an 8-word run shared with a passage', () => {
    expect(withoutQuotes(`They wrote "${copied}" in 2017.`)).not.toContain('BLEU')
    expect(sharedShingle(`As shown, ${copied}`, copied)).not.toBeNull()
    expect(
      sharedShingle('A completely new sentence about other things entirely here.', copied),
    ).toBeNull()
  })

  it('flags a copied sentence and passes original text', async () => {
    const flagged = await similarityCheck(ports, [{ title: 'Results', text: copied }])
    expect(flagged.ok).toBe(false)
    expect(flagged.items[0]).toMatch(/Attention Is All You Need/)
    expect(flagged.detail).toMatch(/not a plagiarism service/)
    const quoted = await similarityCheck(ports, [
      { title: 'Results', text: `Vaswani et al. report "${copied}"` },
    ])
    expect(quoted.ok).toBe(true)
    const original = await similarityCheck(ports, [
      {
        title: 'Results',
        text: 'We trained smaller models on less data and measured how loss changes with size.',
      },
    ])
    expect(original.ok).toBe(true)
  })
})

describe('venue check', () => {
  const profile: VenueProfile = {
    ...(VENUE_PRESETS.generic as VenueProfile),
    requiredSections: ['Introduction', 'Method'],
    pageLimit: 1,
    wordsPerPage: 10,
    wordLimit: null,
  }
  const statement = { title: 'AI-use statement', text: 'We used AI.' }

  it('lists missing sections, page overruns, self-revealing text and leftover placeholders', () => {
    const result = venueCheck(profile, [
      {
        title: 'Introduction',
        text: 'In our previous work we found [VALUE: verify] gains. '.repeat(3),
      },
    ])
    expect(result.ok).toBe(false)
    const all = result.items.join('\n')
    expect(all).toMatch(/"Method" is missing/)
    expect(all).toMatch(/about \d+ pages/)
    expect(all).toMatch(/our previous work/)
    expect(all).toMatch(/AI-use statement, and there is none/)
    expect(all).toMatch(/still marked \[VALUE: verify\]/)
  })

  it('passes a paper that follows the rules', () => {
    const result = venueCheck({ ...profile, pageLimit: 2 }, [
      { title: 'Introduction', text: 'Short text here.' },
      { title: 'Method', text: 'Also short.' },
      statement,
    ])
    expect(result).toMatchObject({ ok: true, items: [] })
  })

  it('picks the preset from the venue name', () => {
    expect(presetForVenue('NeurIPS 2027').name).toBe('NeurIPS')
    expect(presetForVenue('EMNLP 2026').citationStyle).toBe(
      'association-for-computational-linguistics',
    )
    expect(presetForVenue('My Workshop').name).toBe('My Workshop')
  })
})

describe('references', () => {
  const papers = [
    paper({ venue: 'NeurIPS', doi: '10.1/a' }),
    paper({
      id: 'pap_00000000-0000-4000-8000-000000000002' as never,
      title: 'The Attention Story',
      venue: 'Journal of AI',
    }),
    paper({
      id: 'pap_00000000-0000-4000-8000-000000000003' as never,
      title: 'Attention again',
      authors: ['Müller, Jörg'],
      arxivId: '2001.1',
    }),
  ]

  it('makes unique, readable cite keys', () => {
    const keys = [...citeKeys(papers).values()]
    expect(keys).toEqual(['vaswani2017attention', 'vaswani2017attentiona', 'muller2017attention'])
  })

  it('writes BibTeX with escaped text and the right entry types', () => {
    const bib = toBibtex(papers)
    expect(bib).toContain('@inproceedings{vaswani2017attention,')
    expect(bib).toContain('@article{vaswani2017attentiona,')
    expect(bib).toContain('@misc{muller2017attention,')
    expect(bib).toContain('archivePrefix = {arXiv}')
    expect(bibEscape('50% & $5 {x}_1')).toBe('50\\% \\& \\$5 \\{x\\}\\_1')
  })

  it('writes CSL JSON for citeproc', () => {
    const [first, , third] = toCslJson(papers) as Record<string, unknown>[]
    expect(first).toMatchObject({
      id: 'vaswani2017attention',
      type: 'paper-conference',
      DOI: '10.1/a',
    })
    expect(third?.author).toEqual([{ family: 'Müller', given: 'Jörg' }])
  })
})

describe('manuscript Markdown', () => {
  it('cites claims by their papers and keeps AI text readable', () => {
    const doc = docFromBlocks([
      { kind: 'text', text: 'Some *context*.' },
      {
        kind: 'claim',
        claimId: 'c1',
        text: 'A finding.',
        passageIds: ['pas_a', 'pas_b', 'pas_c'],
        runIds: [],
      },
    ])
    const md = docToMarkdown(doc, (id) => ({ pas_a: 'k1', pas_b: 'k1', pas_c: 'k2' })[id])
    expect(md).toBe('Some \\*context\\*.\n\nA finding [@k1; @k2].')
    expect(docText(doc)).toContain('A finding.')
  })

  it('puts the abstract in the title block and anonymizes a double-blind paper', () => {
    const section = (title: string, text: string) => ({
      id: title as never,
      title,
      order: 0,
      version: 1,
      doc: docFromBlocks([{ kind: 'text', text }]),
      text,
      claims: [],
    })
    const md = manuscriptMarkdown({
      title: 'My "paper"',
      sections: [section('Abstract', 'We show things.'), section('Introduction', 'Hello.')],
      citeKey: () => undefined,
      anonymous: true,
    })
    expect(md).toMatch(
      /^---\ntitle: "My \\"paper\\""\nauthor:\n {2}- "Anonymous authors"\nabstract: "We show things."\n---/,
    )
    expect(md).toContain('# Introduction\n\nHello.')
    expect(md).not.toContain('# Abstract')
  })
})

describe('statements', () => {
  it('describes the search from the search log', () => {
    const text = methodologyText({
      searchLog: fixtures.searchLog,
      papers: 3,
      included: 2,
      excluded: 1,
      evidenceCells: 4,
      yearFrom: 2015,
      yearTo: 2024,
    })
    expect(text).toMatch(/^We searched /)
    expect(text).toContain('from 2015 to 2024')
    expect(text).toContain('Screening included 2 papers and excluded 1')
  })

  it('names the models from the audit log and what the researcher approved', () => {
    const entry = (over: Partial<AuditEntry>): AuditEntry => ({
      id: 'a',
      ts: 1,
      actor: 'agent',
      module: 'writing',
      action: 'draft.section',
      jobId: null,
      model: { providerId: 'p', modelId: 'model-x' },
      promptHash: null,
      detail: null,
      ...over,
    })
    const text = aiStatementText(
      [
        entry({}),
        entry({ action: 'review.written', model: { providerId: 'q', modelId: 'model-y' } }),
        entry({
          actor: 'researcher',
          action: 'approval.approved',
          model: null,
          detail: { kind: 'chosen_gap' },
        }),
      ],
      5,
    )
    expect(text).toContain('drafting sections of the text (model-x)')
    expect(text).toContain('writing mock peer reviews of the draft (model-y)')
    expect(text).toContain('5 claims were checked')
    expect(text).toContain('approved the research gap')
    expect(aiStatementText([], 0)).toBe('No AI model was used for this paper.')
  })
})

describe('Zotero mapping', () => {
  it('reads Zotero items, finding arXiv and PubMed ids in their fields', () => {
    expect(
      fromZotero({
        itemType: 'journalArticle',
        title: ' A Paper ',
        creators: [
          { creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' },
          { creatorType: 'editor', name: 'Not An Author' },
        ],
        date: 'March 2021',
        extra: 'PMID: 123\narXiv: 2101.00001',
        publicationTitle: 'Journal',
      }),
    ).toEqual({
      title: 'A Paper',
      year: 2021,
      authors: ['Ada Lovelace'],
      arxivId: '2101.00001',
      pmid: '123',
      venue: 'Journal',
    })
    expect(fromZotero({ itemType: 'attachment', title: 'file.pdf' })).toBeNull()
  })

  it('writes papers as the matching Zotero item types', () => {
    expect(toZotero(paper({ arxivId: '1706.03762' }))).toMatchObject({
      itemType: 'preprint',
      archiveID: 'arXiv:1706.03762',
      creators: [{ creatorType: 'author', firstName: 'Ashish', lastName: 'Vaswani' }],
    })
    expect(toZotero(paper({ venue: 'Proceedings of ACL' })).itemType).toBe('conferencePaper')
    expect(toZotero(paper({ venue: 'Nature', doi: '10.1/n' }))).toMatchObject({
      itemType: 'journalArticle',
      publicationTitle: 'Nature',
      url: 'https://doi.org/10.1/n',
    })
  })
})

describe('export tools', () => {
  it('refuses a citation style whose checksum does not match the pin', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-tools-'))
    try {
      const body = new TextEncoder().encode('<style>changed</style>')
      const fetch = (async () => new Response(body)) as unknown as typeof globalThis.fetch
      await expect(ensureCsl('ieee', { dataDir, fetch })).rejects.toThrow()
      // Nothing usable was left behind.
      const found = fs.readdirSync(dataDir, { recursive: true }).map(String)
      expect(found.filter((f) => f.endsWith('.csl'))).toEqual([])
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
