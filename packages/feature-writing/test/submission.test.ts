import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AuditEntry, Paper } from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { writeAudit } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { checkPaper, doiCheck, titlesMatch } from '../src/checks/doi'
import { sharedShingle, similarityCheck, withoutQuotes } from '../src/checks/similarity'
import { venueCheck } from '../src/checks/venueRules'
import { shortCite } from '../src/cite'
import { saveVenue } from '../src/db/manuscript'
import { docFromBlocks, docText, docToMarkdown, sentences } from '../src/doc'
import { bibEscape, citeKeys, toBibtex, toCslJson } from '../src/export/bibtex'
import { ensureCsl } from '../src/export/tools'
import { manuscriptMarkdown } from '../src/jobs/export'
import { fromZotero, toZotero } from '../src/jobs/zotero'
import {
  type AiUseFacts,
  aiStatementText,
  type MethodologyFacts,
  methodologyText,
  writeStatements,
} from '../src/statements'
import { presetForVenue, templateNote, VENUE_PRESETS, type VenueProfile } from '../src/venues'
import { setup } from './setup'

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

  it('matches a title renamed with a few words added, but not a different paper', () => {
    expect(
      titlesMatch(
        'Multilingual Retrieval-Augmented Generation for Knowledge-Intensive Task',
        'Multilingual Retrieval-Augmented Generation for Knowledge-Intensive Question Answering Task',
      ),
    ).toBe(true)
    expect(
      titlesMatch(
        'Dense Passage Retrieval for Open-Domain Question Answering',
        'Sparse Passage Retrieval for Closed-Domain Question Answering',
      ),
    ).toBe(false)
  })

  it('does not end a sentence at "et al." or "e.g."', () => {
    expect(
      sentences('LoRA helps (Choi et al. 2025). It works, e.g. on QA. See Fig. 2 for more.'),
    ).toEqual(['LoRA helps (Choi et al. 2025).', 'It works, e.g. on QA.', 'See Fig. 2 for more.'])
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
    expect(flagged.open?.[0]?.text).toMatch(/Attention Is All You Need/)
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

  it('reports each sentence it compares, with the total', async () => {
    const seen: [number, number][] = []
    await similarityCheck(
      ports,
      [
        {
          title: 'Results',
          text: 'We trained smaller models on less data and measured the loss. Short one. We then compared every model with the same eight held-out sets.',
        },
      ],
      { onSentence: (done, total) => seen.push([done, total]) },
    )
    expect(seen).toEqual([
      [0, 2],
      [1, 2],
    ])
  })
})

describe('authors that are not people', () => {
  it('leaves "Association for Computational Linguistics 2026" out of citations', () => {
    const paper = {
      ...fixtures.papers[0],
      authors: ['Association for Computational Linguistics 2026', 'Jialun Cao', 'Qiming Zhu'],
    } as Paper
    expect(shortCite(paper)).toBe(`Cao et al. ${paper.year}`)
    expect(toBibtex([paper])).toContain('author = {Jialun Cao and Qiming Zhu}')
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

  it('asks for a title, and for authors when the review is not double-blind', () => {
    const sections = [
      { title: 'Introduction', text: 'Short.' },
      { title: 'Method', text: 'Short.' },
      statement,
    ]
    const items = (doubleBlind: boolean, paper: { title: string; authors: string[] }) =>
      venueCheck({ ...profile, doubleBlind }, sections, { paper }).items.join(' ')
    expect(items(false, { title: ' ', authors: [] })).toMatch(/no title.*no authors/)
    expect(items(true, { title: 'A title', authors: [] })).toBe('')
    expect(items(false, { title: 'A title', authors: ['Ada Lovelace'] })).toBe('')
  })

  it('says which venues need a style file this app cannot ship', () => {
    expect(templateNote(VENUE_PRESETS.neurips as VenueProfile)).toMatch(/official NeurIPS/)
    expect(templateNote(VENUE_PRESETS.acl as VenueProfile)).toMatch(/official ACL/)
    expect(templateNote(VENUE_PRESETS.ieee as VenueProfile)).toBeNull()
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

  const plain = (title: string, text: string) => ({
    id: title as never,
    title,
    order: 1,
    version: 1,
    doc: docFromBlocks([{ kind: 'text', text }]),
    text,
    claims: [],
  })

  it('keeps the sources of claims in the abstract, and prints its signs as they are', () => {
    const abstract = {
      ...plain('Abstract', ''),
      doc: docFromBlocks([
        { kind: 'text', text: 'Runs cost $5 or $9.' },
        {
          kind: 'claim',
          claimId: 'c1' as never,
          text: 'Prior work uses attention.',
          passageIds: ['p1' as never],
          runIds: [],
        },
      ]),
      text: 'Runs cost $5 or $9.\nPrior work uses attention.',
    }
    const md = manuscriptMarkdown({
      title: 'From $5 to $9',
      sections: [abstract],
      citeKey: () => 'k1',
      anonymous: false,
    })
    // Two backslashes: one for the JSON string, one for Pandoc.
    expect(md).toContain('title: "From \\\\$5 to \\\\$9"')
    expect(md).toContain('Runs cost \\\\$5 or \\\\$9.')
    expect(md).toContain('Prior work uses attention [@k1].')
  })

  it('prints the AI-use statement in the paper, unless the venue takes it elsewhere', () => {
    const paper = {
      title: 'Paper',
      sections: [
        plain('Introduction', 'Hello.'),
        plain('AI-use statement', 'The authors used AI models.'),
      ],
      citeKey: () => undefined,
      anonymous: false,
    }
    expect(manuscriptMarkdown(paper)).toContain('# AI-use statement\n\nThe authors used AI models.')
    expect(manuscriptMarkdown({ ...paper, aiStatement: false })).not.toContain('AI models')
  })

  it('names the authors, but not in a double-blind paper', () => {
    const paper = {
      title: 'Paper',
      authors: ['Ada Lovelace (Analytical Engines)', 'Alan Turing'],
      sections: [plain('Introduction', 'Hello.')],
      citeKey: () => undefined,
    }
    expect(manuscriptMarkdown({ ...paper, anonymous: false })).toContain(
      'author:\n  - "Ada Lovelace (Analytical Engines)"\n  - "Alan Turing"',
    )
    expect(manuscriptMarkdown({ ...paper, anonymous: true })).not.toContain('Lovelace')
  })

  it('keeps dollar, at, caret and tilde signs as text', () => {
    const md = docToMarkdown(
      docFromBlocks([{ kind: 'text', text: 'Costs $5 to $9, mail @ada, x^2^ and ~y~.' }]),
      () => undefined,
    )
    expect(md).toBe('Costs \\$5 to \\$9, mail \\@ada, x\\^2\\^ and \\~y\\~.')
  })

  it('writes tables and figures with their captions', () => {
    const md = docToMarkdown(
      {
        type: 'doc',
        content: [
          {
            type: 'tableBlock',
            attrs: {
              caption: 'Scores.',
              rows: [
                ['Run', 'a|b'],
                ['Baseline', '0.5'],
              ],
              runIds: [],
            },
          },
          { type: 'figureBlock', attrs: { file: 'figures/abc.png', caption: 'A [miner].' } },
        ],
      },
      () => undefined,
    )
    expect(md).toBe(
      '| Run | a\\|b |\n| --- | --- |\n| Baseline | 0.5 |\n\nTable: Scores.\n\n![A \\[miner\\].](figures/abc.png)',
    )
  })
})

describe('statements', () => {
  const ts = Date.UTC(2026, 0, 2)
  const facts: MethodologyFacts = {
    searchLog: [{ source: 'openalex', query: 'rag', resultCount: 30, ts }],
    papers: 30,
    included: 2,
    excluded: 1,
    evidence: { cells: 4, abstractOnly: 0 },
    citationsFollowed: false,
    screening: null,
  }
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
  const use = (over: Partial<AiUseFacts> = {}): AiUseFacts => ({
    audit: [entry({})],
    supported: 0,
    accepted: { claim: 0, prose: 0 },
    aiTextLeft: 0,
    ...over,
  })

  it('describes the search from the search log', () => {
    const text = methodologyText({
      ...facts,
      searchLog: fixtures.searchLog,
      yearFrom: 2015,
      yearTo: 2024,
    })
    expect(text).toMatch(/^We searched /)
    expect(text).toContain('from 2015 to 2024')
    expect(text).toContain('Screening included 2 papers and excluded 1')
  })

  it('never names a source that failed as searched', () => {
    const text = methodologyText({
      ...facts,
      searchLog: [
        ...facts.searchLog,
        { source: 'dblp', query: 'rag', resultCount: 0, ts, error: 'dblp sent a web page' },
        { source: 'core', query: 'rag', resultCount: 0, ts, error: 'HTTP 401' },
      ],
    })
    expect(text).toContain('We searched OpenAlex on 2026-01-02 with 1 distinct queries')
    expect(text).toContain('returned 30 records')
    expect(text).toContain('DBLP and CORE could not be searched')
  })

  it('says when some searches of a source failed', () => {
    const text = methodologyText({
      ...facts,
      searchLog: [
        ...facts.searchLog,
        { source: 'semanticscholar', query: 'rag', resultCount: 5, ts },
        { source: 'semanticscholar', query: 'llm', resultCount: 0, ts, error: 'HTTP 429' },
      ],
    })
    expect(text).toContain('We searched OpenAlex and Semantic Scholar')
    expect(text).toContain('1 of the searches of Semantic Scholar failed')
  })

  it('mentions the citation search only when it found something, and no year rule', () => {
    expect(methodologyText(facts)).not.toMatch(/citing papers/)
    const text = methodologyText({ ...facts, citationsFollowed: true })
    expect(text).toMatch(/references and citing papers/)
    expect(text).not.toMatch(/year limit/)
  })

  it('says that a model proposed the screening, and what the researcher changed', () => {
    const screening = { models: ['model-x'], criteria: true, reviewed: 100, changed: 3 }
    expect(methodologyText({ ...facts, screening })).toContain(
      'An AI model (model-x) suggested a decision for each paper, based on the review questions and criteria; the authors reviewed 100 suggestions and changed 3.',
    )
    // An older screening did not record the changes, or was never approved.
    expect(methodologyText({ ...facts, screening: { ...screening, changed: null } })).toMatch(
      /the authors reviewed 100 suggestions\./,
    )
    expect(
      methodologyText({ ...facts, screening: { ...screening, reviewed: 0, criteria: false } }),
    ).toContain('An AI model (model-x) suggested a decision for each paper.')
  })

  it.each([
    [undefined, true],
    [false, false],
  ])(
    'names the screening models unless the AI-use statement stays out of the paper (%s)',
    async (aiStatementInPaper, named) => {
      const { project, ports } = setup({
        ports: {
          papers: {
            ...createFakePorts().papers,
            listSearchLog: async () => [{ ts: 1, source: 'arxiv', query: 'q', resultCount: 3 }],
          },
        },
      })
      writeAudit(project.db, {
        id: '00000000-0000-4000-8000-0000000000aa',
        ts: 1,
        module: 'literature',
        jobId: null,
        actor: 'agent',
        action: 'screening.generated',
        model: { providerId: 'p', modelId: 'model-x' },
        promptHash: null,
        detail: { criteria: true },
      })
      saveVenue(project.db, { ...(VENUE_PRESETS.generic as VenueProfile), aiStatementInPaper })
      const { methodology, aiStatement } = await writeStatements({ db: project.db, ports })
      expect(methodology).toContain('We searched arXiv')
      expect(methodology.includes('An AI model (model-x)')).toBe(named)
      // The author still has the full record, to give to the venue.
      expect(aiStatement).toContain('suggesting screening decisions')
      expect(aiStatement).toContain('model-x')
    },
  )

  it('says how much of the evidence rests on abstracts alone', () => {
    const text = methodologyText({ ...facts, evidence: { cells: 358, abstractOnly: 346 } })
    expect(text).toContain('346 of them rest on the abstract only')
  })

  it('names the models from the audit log and what the researcher approved', () => {
    const text = aiStatementText(
      use({
        audit: [
          entry({}),
          entry({ action: 'review.written', model: { providerId: 'q', modelId: 'model-y' } }),
          entry({ action: 'evidence.generated' }),
          entry({
            actor: 'researcher',
            action: 'approval.approved',
            model: null,
            detail: { kind: 'chosen_gap' },
          }),
        ],
        supported: 5,
      }),
    )
    expect(text).toContain('drafting sections of the text (model-x)')
    expect(text).toContain('writing mock peer reviews of the draft (model-y)')
    expect(text).toContain('extracting the evidence table')
    expect(text).toContain('Two AI models of different families checked 5 claims')
    expect(text).toContain('approved the research gap')
    expect(text).toContain('accepted or rewrote all AI-drafted text')
    expect(aiStatementText(use({ audit: [] }))).toBe('No AI model was used for this paper.')
  })

  it('claims nothing about AI text that is still unaccepted, or about checks that did not pass', () => {
    const text = aiStatementText(use({ aiTextLeft: 2 }))
    expect(text).not.toMatch(/accepted or rewrote/)
    expect(text).not.toMatch(/Two AI models/)
    expect(text).not.toMatch(/Every claim/)
  })

  it('counts what the authors accepted themselves', () => {
    const text = aiStatementText(use({ supported: 5, accepted: { claim: 2, prose: 1 } }))
    expect(text).toMatch(/2 claims.*did not both confirm/)
    expect(text).toMatch(/1 statement without a citation/)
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
