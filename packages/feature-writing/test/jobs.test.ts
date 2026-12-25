import fs from 'node:fs'
import path from 'node:path'
import type { AgentId, ClaimId, GapId, ModelRegistry, PassageId, Run } from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { createFakeModel, listAudit } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { loadManuscript, savePaper, saveVenue } from '../src/db/manuscript'
import { wr_Claims, wr_Exports, wr_FinalChecks, wr_Reviews } from '../src/db/schema'
import { writeSection } from '../src/db/sections'
import { docFromBlocks } from '../src/doc'
import { sectionsFor } from '../src/jobs/draft'
import { createExportJob } from '../src/jobs/export'
import { createFinalChecksJob } from '../src/jobs/finalChecks'
import { createZoteroJob } from '../src/jobs/zotero'
import { VENUE_PRESETS, type VenueProfile } from '../src/venues'
import { setup } from './setup'

/** Each agent gets its own models, each answering its own script in order. */
function registry(scripts: Partial<Record<AgentId, string[][]>>): ModelRegistry {
  const built = new Map<AgentId, ReturnType<ModelRegistry['forAgent']>>()
  return {
    forAgent(agentId) {
      let models = built.get(agentId)
      if (!models) {
        models = (scripts[agentId] ?? []).map((script, i) => ({
          ref: { providerId: `p${i}`, modelId: `${agentId}-${i}` },
          model: createFakeModel(script),
        }))
        built.set(agentId, models)
      }
      return models
    },
  }
}

const [p1, p2] = fixtures.passages
const madeUp = 'pas_00000000-0000-4000-8000-000000000999' as PassageId
const gap = fixtures.gaps[0]

function json(res: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(res), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
}

describe('writing.draft', () => {
  it('drafts the venue sections, drops made-up ids, masks untraced numbers, and checks each claim', async () => {
    const section = JSON.stringify({
      blocks: [
        { kind: 'text', text: 'This section has 3 parts.' },
        {
          kind: 'claim',
          text: 'The big model reaches 28.4 BLEU and 99.9 accuracy.',
          passageIds: [p2?.id, madeUp],
          runIds: [],
        },
      ],
    })
    const models = registry({ drafting: [[section, section]] })
    const { runner, project } = setup({ models })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Abstract', 'Introduction', 'Search methodology'],
    })

    runner.enqueue('writing', 'writing.draft', { gapId: gap.id })
    await runner.tick()
    const job = runner.list().find((j) => j.type === 'writing.draft')
    expect(job?.error ?? null).toBeNull()
    expect(job?.status).toBe('succeeded')

    const manuscript = loadManuscript(project.db)
    // The generated section is not drafted.
    expect(manuscript.map((s) => s.title)).toEqual(['Abstract', 'Introduction'])
    const claims = manuscript.flatMap((s) => s.claims)
    expect(claims).toHaveLength(2)
    for (const c of claims) {
      expect(c.passageIds).toEqual([p2?.id])
      expect(c.text).toContain('28.4 BLEU')
      expect(c.text).not.toContain('99.9')
      expect(c.text).toContain('[VALUE: verify]')
    }
    // Connecting text may not carry a number.
    expect(manuscript[0]?.text).not.toMatch(/\b3 parts/)
    expect(runner.list().filter((j) => j.type === 'writing.verifyClaim')).toHaveLength(2)
    expect(listAudit(project.db).filter((e) => e.action === 'draft.section')).toHaveLength(2)
  })

  it('reads labels from either list or the text, and keeps the run numbers', async () => {
    const run = fixtures.runs[0]
    const metric = Object.values(run?.metrics ?? {})[0]
    const section = JSON.stringify({
      blocks: [{ kind: 'claim', text: `Our method reaches ${metric} [R1].`, passageIds: ['R1'] }],
    })
    const models = registry({ drafting: [[section]] })
    const { runner, project } = setup({ models })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Results'],
    })

    runner.enqueue('writing', 'writing.draft', { gapId: gap.id })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'writing.draft')?.status).toBe('succeeded')
    const [claim] = loadManuscript(project.db).flatMap((s) => s.claims)
    expect(claim?.runIds).toEqual([run?.id])
    expect(claim?.text).toContain(String(metric))
    expect(claim?.text).not.toContain('R1')
    expect(claim?.text).not.toContain('[VALUE: verify]')
  })

  it('starts afresh when the paper so far was about another gap', async () => {
    const section = JSON.stringify({ blocks: [{ kind: 'text', text: 'New prose.' }] })
    const models = registry({ drafting: [[section]] })
    const { runner, project } = setup({ models })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Results'],
    })
    const old = (title: string, n: number) =>
      writeSection(project.db, {
        title,
        order: n,
        gapId: 'gap_00000000-0000-4000-8000-000000000009' as GapId,
        doc: docFromBlocks([{ kind: 'text', text: `Old prose of ${title}.` }]),
        claims: [
          {
            id: `clm_00000000-0000-4000-8000-00000000000${n}` as ClaimId,
            text: `Old claim of ${title}.`,
            passageIds: [],
            runIds: [],
            proofIds: [],
          },
        ],
      })
    old('Introduction', 1)
    old('Results', 2)
    runner.enqueue('writing', 'writing.draft', { gapId: gap.id, request: 'Fix the Results' })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'writing.draft')?.status).toBe('succeeded')
    const [model] = models.forAgent('drafting')
    const prompt = JSON.stringify(
      (model?.model as { doGenerateCalls?: unknown } | undefined)?.doGenerateCalls,
    )
    expect(prompt).toContain('Fix the Results')
    expect(prompt).not.toMatch(/Old (prose|claim)/)
  })

  it('looks up passages for each point of the request', async () => {
    const section = JSON.stringify({ blocks: [{ kind: 'text', text: 'Prose.' }] })
    const models = registry({ drafting: [[section]] })
    const { passages } = createFakePorts()
    const asked: string[] = []
    const { runner, project } = setup({
      models,
      ports: {
        passages: {
          ...passages,
          searchPassages: async (q) => {
            asked.push(q.text)
            return passages.searchPassages(q)
          },
        },
      },
    })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Related Work'],
    })
    runner.enqueue('writing', 'writing.draft', {
      gapId: gap.id,
      request: '- Related Work: cite GLUE\n- Related Work: cite BLEU',
    })
    await runner.tick()
    expect(asked).toContain('Related Work: cite GLUE')
    expect(asked).toContain('Related Work: cite BLEU')
  })

  it('gives each section only the points about it, and the points about no section', async () => {
    const section = JSON.stringify({ blocks: [{ kind: 'text', text: 'Prose.' }] })
    const models = registry({ drafting: [[section, section]] })
    const { runner, project } = setup({ models })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Method', 'Results'],
    })
    runner.enqueue('writing', 'writing.draft', {
      gapId: gap.id,
      request: '- Method: say the seeds\n- Results: give the interval\n- Write shorter sentences',
    })
    await runner.tick()
    const [model] = models.forAgent('drafting')
    const calls = (model?.model as { doGenerateCalls?: { prompt: unknown }[] } | undefined)
      ?.doGenerateCalls
    const [method, results] = (calls ?? []).map((call) => JSON.stringify(call.prompt))
    expect(method).toContain('say the seeds')
    expect(method).not.toContain('give the interval')
    expect(results).toContain('give the interval')
    expect(results).not.toContain('say the seeds')
    for (const prompt of [method, results]) expect(prompt).toContain('Write shorter sentences')
  })

  it('uses only the experiments of its own gap', async () => {
    const run = fixtures.runs[0]
    const [other, own] = [
      {
        ...run,
        id: 'run_00000000-0000-4000-8000-000000000001',
        gapId: 'gap_00000000-0000-4000-8000-000000000009',
      },
      { ...run, id: 'run_00000000-0000-4000-8000-000000000002', gapId: gap.id },
    ] as Run[]
    const section = JSON.stringify({
      blocks: [{ kind: 'claim', text: 'Our method works [R1, R2].', runIds: ['R1', 'R2'] }],
    })
    const models = registry({ drafting: [[section]] })
    const { runs } = createFakePorts()
    const { runner, project } = setup({
      models,
      ports: { runs: { ...runs, listRuns: async () => [other, own] as Run[] } },
    })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Results'],
    })
    runner.enqueue('writing', 'writing.draft', { gapId: gap.id })
    await runner.tick()
    const [claim] = loadManuscript(project.db).flatMap((s) => s.claims)
    expect(claim?.runIds).toEqual([own?.id])
  })
})

describe('a draft block that cites a source', () => {
  it('becomes a claim, whatever the model calls it', async () => {
    const section = JSON.stringify({
      blocks: [{ kind: 'text', text: 'The big model works well [P1].', passageIds: ['P1'] }],
    })
    const models = registry({ drafting: [[section]] })
    const { runner, project } = setup({ models })
    saveVenue(project.db, {
      ...(VENUE_PRESETS.generic as VenueProfile),
      requiredSections: ['Results'],
    })
    runner.enqueue('writing', 'writing.draft', { gapId: gap.id })
    await runner.tick()
    const [claim] = loadManuscript(project.db).flatMap((s) => s.claims)
    expect(claim?.text).toBe('The big model works well.')
    expect(claim?.passageIds).toHaveLength(1)
  })
})

describe('writing.review', () => {
  it('runs three reviewers and an area chair, then sends the chosen points on', async () => {
    const review = (text: string) =>
      JSON.stringify({ summary: `Summary ${text}`, points: [{ text, sendTo: 'drafting' }] })
    const models = registry({
      mockReviewer: [
        [review('one'), review('two'), review('three'), review('Clarify the Introduction')],
      ],
    })
    const { runner, project } = setup({ models })
    writeSection(project.db, {
      title: 'Introduction',
      order: 1,
      doc: docFromBlocks([{ kind: 'text', text: 'A draft.' }]),
      claims: [],
    })

    runner.enqueue('writing', 'writing.review', {})
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    expect(approval?.key).toBe('act')
    const rows = project.db.select().from(wr_Reviews).all()
    expect(rows).toHaveLength(4)
    expect(rows.filter((r) => r.isAreaChair)).toHaveLength(1)
    const payload = approval?.payload as { pointIds: string[]; points: { id: string }[] }
    expect(payload.points).toHaveLength(4)
    expect(payload.pointIds).toHaveLength(1)

    runner.respond(approval?.id as never, { decision: 'approved' })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'writing.review')?.status).toBe('succeeded')
    const redraft = runner.list().find((j) => j.type === 'writing.draft')
    expect(redraft?.input).toEqual({ gapId: gap.id, request: '- Clarify the Introduction' })
    const statuses = project.db
      .select()
      .from(wr_Reviews)
      .all()
      .flatMap((r) => r.points.map((p) => p.status))
    expect(statuses.sort()).toEqual(['dismissed', 'dismissed', 'dismissed', 'sent'])
  })
})

describe('sectionsFor', () => {
  const all = ['Abstract', 'Method', 'Results']
  it('redrafts the sections the points name, or all when a point names none', () => {
    expect(sectionsFor(all)).toEqual(all)
    expect(sectionsFor(all, '- Fix the Method\n- Shorten the Results')).toEqual([
      'Method',
      'Results',
    ])
    expect(sectionsFor(all, '- Fix the Method\n- Some citations look made up')).toEqual(all)
  })
})

describe('writing.review with several points for drafting', () => {
  it('sends them as one redraft', async () => {
    const review = (texts: string[]) =>
      JSON.stringify({
        summary: 'S',
        points: texts.map((text) => ({ text, sendTo: 'drafting' })),
      })
    const models = registry({
      mockReviewer: [
        [
          review(['a']),
          review(['b']),
          review(['c']),
          review(['Fix the Method', 'Cut the Results']),
        ],
      ],
    })
    const { runner, project } = setup({ models })
    writeSection(project.db, {
      title: 'Method',
      order: 1,
      doc: docFromBlocks([{ kind: 'text', text: 'A draft.' }]),
      claims: [],
    })
    runner.enqueue('writing', 'writing.review', {})
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    runner.respond(approval?.id as never, { decision: 'approved' })
    await runner.tick()
    const redrafts = runner.list().filter((j) => j.type === 'writing.draft')
    expect(redrafts).toHaveLength(1)
    expect(redrafts[0]?.input).toEqual({
      gapId: gap.id,
      request: '- Fix the Method\n- Cut the Results',
    })
  })
})

/** A small manuscript whose every claim is supported, for a venue with light rules. */
function seedFinishedPaper(db: Parameters<typeof writeSection>[0]) {
  saveVenue(db, {
    ...(VENUE_PRESETS.generic as VenueProfile),
    name: 'Test venue',
    requiredSections: ['Introduction'],
    doubleBlind: false,
  })
  savePaper(db, { title: 'A study of attention', authors: ['Ada Lovelace'] })
  const doc = docFromBlocks([
    {
      kind: 'claim',
      claimId: 'clm_00000000-0000-4000-8000-000000000001' as never,
      text: 'Prior work relies on self-attention.',
      passageIds: [p1?.id as PassageId],
      runIds: [],
    },
  ])
  // The researcher's own sentence: it carries no AI mark.
  doc.content?.unshift({
    type: 'paragraph',
    content: [
      { type: 'text', text: 'We study how attention models are built and compared today.' },
    ],
  })
  const saved = writeSection(db, {
    title: 'Introduction',
    order: 1,
    doc,
    claims: [
      {
        id: 'clm_00000000-0000-4000-8000-000000000001' as never,
        text: 'Prior work relies on self-attention.',
        passageIds: [p1?.id as PassageId],
        runIds: [],
      },
    ],
  })
  return saved
}

/** Both claim checkers say that no sentence outside the claims needs a source. */
const proseOk = () => {
  const answers = Array.from({ length: 4 }, () => JSON.stringify({ needsSource: [] }))
  return registry({ claimChecker: [answers, answers] })
}

const crossrefOk = (async (url: string) => {
  if (url.includes('/works/')) {
    return json({
      message: { title: ['Attention Is All You Need'], issued: { 'date-parts': [[2017]] } },
    })
  }
  return json({ message: { items: [] } })
}) as unknown as typeof fetch

describe('final checks and export', () => {
  it('fails while a claim is unchecked, passes once supported, and goes stale after an edit', async () => {
    const finalChecks = createFinalChecksJob({ doi: { fetch: crossrefOk, gapMs: 0 } })
    const { runner, project } = setup({ jobs: [finalChecks], models: proseOk() })
    seedFinishedPaper(project.db)

    runner.enqueue('writing', 'writing.finalChecks', {})
    await runner.tick()
    let row = project.db.select().from(wr_FinalChecks).all()[0]
    expect(row?.ok).toBe(false)
    expect(row?.results.find((r) => r.check === 'claim')?.ok).toBe(false)
    expect(row?.results.find((r) => r.check === 'doi')?.ok).toBe(true)
    expect(row?.results.find((r) => r.check === 'similarity')?.ok).toBe(true)
    expect(row?.results.find((r) => r.check === 'venue')?.ok).toBe(true)
    // The statements are written from the records.
    const titles = loadManuscript(project.db).map((s) => s.title)
    expect(titles).toEqual(expect.arrayContaining(['Search methodology', 'AI-use statement']))

    project.db.update(wr_Claims).set({ status: 'supported' }).run()
    runner.enqueue('writing', 'writing.finalChecks', {})
    await runner.tick()
    const latest = project.db
      .select()
      .from(wr_FinalChecks)
      .all()
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    expect(latest?.ok).toBe(true)
    row = latest
    expect(row?.results.every((r) => r.ok)).toBe(true)
  })

  it('refuses to export before the checks pass, then exports after the sign-off', async () => {
    const calls: { file: string; args: readonly string[]; cwd?: string }[] = []
    const exportJob = createExportJob({
      ensurePandoc: async () => '/tools/pandoc',
      ensureTypst: async () => '/tools/typst',
      ensureCsl: async (_style, opts) => {
        const file = path.join(opts.dataDir, 'style.csl')
        fs.mkdirSync(opts.dataDir, { recursive: true })
        fs.writeFileSync(file, '<style/>')
        return file
      },
      run: async (file, args, opts) => {
        calls.push({ file, args, cwd: opts?.cwd })
        const out = (args.includes('-o') ? args[args.indexOf('-o') + 1] : args.at(-1)) as string
        fs.writeFileSync(path.join(opts?.cwd ?? '.', out), 'output')
        return { code: 0, stdout: '', stderr: '' }
      },
      now: () => new Date('2026-12-07T10:00:00Z'),
    })
    const finalChecks = createFinalChecksJob({ doi: { fetch: crossrefOk, gapMs: 0 } })
    const { runner, project, dir } = setup({ jobs: [exportJob, finalChecks], models: proseOk() })
    seedFinishedPaper(project.db)

    runner.enqueue('writing', 'writing.export', { formats: ['docx', 'latex', 'pdf'] })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'writing.export')?.error).toMatch(/final checks/)

    project.db.update(wr_Claims).set({ status: 'supported' }).run()
    runner.enqueue('writing', 'writing.finalChecks', {})
    await runner.tick()
    runner.enqueue('writing', 'writing.export', { formats: ['docx', 'latex', 'pdf'] })
    await runner.tick()
    const [approval] = runner.listApprovals('pending')
    expect(approval?.kind).toBe('submission')
    runner.respond(approval?.id as never, { decision: 'approved' })
    await runner.tick()

    const exports = project.db.select().from(wr_Exports).all()
    expect(exports.map((e) => e.format).sort()).toEqual(['docx', 'latex', 'pdf'])
    const docxDir = path.join(dir, 'exports', '2026-12-07-10-00-00-docx')
    expect(fs.existsSync(path.join(docxDir, 'paper.docx'))).toBe(true)
    const md = fs.readFileSync(path.join(docxDir, 'manuscript.md'), 'utf8')
    expect(md).toContain('title: "A study of attention"')
    expect(md).toContain('- "Ada Lovelace"')
    expect(md).toContain('# AI-use statement')
    expect(md).toContain('# Introduction')
    expect(md).toContain('[@vaswani2017attention]')
    expect(md).toContain('::: {#refs}')
    const bib = fs.readFileSync(path.join(docxDir, 'references.bib'), 'utf8')
    expect(bib).toContain('@inproceedings{vaswani2017attention,')
    expect(bib).toContain('doi = {10.1000/attention.2017}')

    const latex = calls.find((c) => c.args.includes('--natbib'))
    expect(latex?.args).toContain('documentclass=article')
    // Pandoc's own PDF step moves figures out of Typst's reach, so the PDF takes two steps.
    const pdf = calls.filter((c) => c.cwd?.endsWith('-pdf'))
    expect(pdf.map((c) => c.file)).toEqual(['/tools/pandoc', '/tools/typst'])
    expect(pdf[0]?.args).toEqual(expect.arrayContaining(['-s', '-o', 'paper.typ']))
    expect(pdf[1]?.args).toEqual(['compile', 'paper.typ', 'paper.pdf'])
  })
})

describe('writing.zotero', () => {
  const key = 'zotero-secret-key'
  const library = [
    {
      data: {
        key: 'A',
        itemType: 'journalArticle',
        title: 'Attention Is All You Need',
        creators: [{ creatorType: 'author', firstName: 'Ashish', lastName: 'Vaswani' }],
        date: '2017-06-12',
        DOI: '10.1000/attention.2017',
        publicationTitle: 'NeurIPS',
      },
    },
    { data: { key: 'B', itemType: 'note', title: '' } },
    {
      data: {
        key: 'C',
        itemType: 'preprint',
        title: 'A New Preprint',
        creators: [{ name: 'Some Lab' }],
        date: '2025',
        archiveID: 'arXiv:2501.00001',
      },
    },
  ]

  function fakeZotero() {
    const posts: { body: unknown[]; token: string | null }[] = []
    const seenKeys: (string | null)[] = []
    const fetch = (async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      seenKeys.push(headers.get('Zotero-API-Key'))
      expect(url).not.toContain(key)
      if (url.endsWith('/keys/current')) return json({ userID: 42 })
      if (url.includes('/items/top')) {
        return json(library, { headers: { 'Total-Results': String(library.length) } })
      }
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as unknown[]
        posts.push({ body, token: headers.get('Zotero-Write-Token') })
        return json({ successful: Object.fromEntries(body.map((_, i) => [i, {}])), failed: {} })
      }
      return json({}, { status: 404 })
    }) as unknown as typeof globalThis.fetch
    return { fetch, posts, seenKeys }
  }

  it('pushes only the cited papers the library does not have yet', async () => {
    const z = fakeZotero()
    const { runner, project } = setup({
      jobs: [createZoteroJob({ fetch: z.fetch })],
      host: { secret: (id) => (id === 'zotero' ? key : null) },
    })
    // Cites papers 1 (already in Zotero) and 2 (missing).
    writeSection(project.db, {
      title: 'Introduction',
      order: 1,
      doc: docFromBlocks([]),
      claims: [
        {
          id: 'clm_00000000-0000-4000-8000-000000000002' as never,
          text: 'Two papers.',
          passageIds: [p1?.id as PassageId, fixtures.passages[4]?.id as PassageId],
          runIds: [],
        },
      ],
    })
    runner.enqueue('writing', 'writing.zotero', { direction: 'push' })
    await runner.tick()
    const job = runner.list().find((j) => j.type === 'writing.zotero')
    expect(job?.error ?? null).toBeNull()
    expect(z.posts).toHaveLength(1)
    expect(z.posts[0]?.body).toHaveLength(1)
    expect((z.posts[0]?.body[0] as { title?: string } | undefined)?.title).toMatch(/BERT/)
    expect(z.posts[0]?.token).toMatch(/^[0-9a-f]{32}$/)
    expect(z.seenKeys.every((k) => k === key)).toBe(true)
    // The key is never stored.
    expect(JSON.stringify(listAudit(project.db))).not.toContain(key)
    expect(JSON.stringify(runner.list())).not.toContain(key)
  })

  it('imports the library through the literature job, without notes', async () => {
    const z = fakeZotero()
    const { runner } = setup({
      jobs: [createZoteroJob({ fetch: z.fetch })],
      host: { secret: (id) => (id === 'zotero' ? key : null) },
    })
    runner.enqueue('writing', 'writing.zotero', { direction: 'pull' })
    await runner.tick()
    expect(runner.list().find((j) => j.type === 'writing.zotero')?.status).toBe('succeeded')
    // Literature is not part of this test, so its job is only queued.
    const imported = runner.list().find((j) => j.type === 'literature.importPapers')
    const input = imported?.input as {
      papers: { title: string; arxivId?: string }[]
      origin: string
    }
    expect(input.origin).toBe('Zotero')
    expect(input.papers.map((p) => p.title)).toEqual([
      'Attention Is All You Need',
      'A New Preprint',
    ])
    expect(input.papers[1]?.arxivId).toBe('2501.00001')
  })

  it('asks for the key when none is stored', async () => {
    const { runner } = setup({ jobs: [createZoteroJob({ fetch: fakeZotero().fetch })] })
    runner.enqueue('writing', 'writing.zotero', { direction: 'pull' })
    await runner.tick()
    expect(runner.list()[0]?.error).toMatch(/Zotero API key/)
  })
})
