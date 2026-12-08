import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { savePapers } from '../src/db/papers'
import { createLiteratureModule } from '../src/worker'
import { setup } from './setup'

describe('literature.chat', () => {
  it('answers from the passages it was shown, and drops ids it was not shown', async () => {
    // The fake ports know the fixture passages; one id below is made up.
    const shown = fixtures.passages.find((p) => !p.hiddenTextFlag && /transformer/i.test(p.text))
    expect(shown).toBeDefined()
    const madeUp = 'pas_00000000-0000-4000-8000-000000000999'
    const { runner, queries, events } = setup({
      fakeScript: [
        JSON.stringify({ answer: 'Transformers use attention.', passageIds: [shown?.id, madeUp] }),
      ],
    })

    runner.enqueue('literature', 'literature.chat', { question: 'transformer' })
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    const chat = (await queries.call('literature', 'chat.list', undefined)) as {
      messages: { role: string; text: string; passageIds: string[] }[]
    }
    expect(chat.messages.map((m) => [m.role, m.text, m.passageIds])).toEqual([
      ['researcher', 'transformer', []],
      ['assistant', 'Transformers use attention.', [shown?.id]],
    ])
    // The answer streamed to the screen as it was written.
    const drafts = events.flatMap((e) =>
      e.type === 'progress' && typeof (e.data as { draft?: unknown })?.draft === 'string'
        ? [(e.data as { draft: string }).draft]
        : [],
    )
    expect(drafts.at(-1)).toBe('Transformers use attention.')
  })

  it('says so when no passage matches, without calling a model', async () => {
    const { runner, queries } = setup()
    runner.enqueue('literature', 'literature.chat', { question: 'zzz-nothing-matches' })
    await runner.tick()
    const chat = (await queries.call('literature', 'chat.list', undefined)) as {
      messages: { text: string }[]
    }
    expect(chat.messages[1]?.text).toMatch(/No passage/)
  })
})

describe('literature.importPapers', () => {
  it('saves the papers once, merged with duplicates, and starts processing them', async () => {
    const { project, runner } = setup({
      module: createLiteratureModule({
        process: {
          download: async () => ({ path: null, reason: 'No free PDF was found' }),
          extractDocling: async () => [],
        },
      }),
    })
    savePapers({ db: project.db }, [
      { doi: '10.1/a', title: 'A', year: 2024, authors: ['X'], sources: ['crossref'] },
    ])
    runner.enqueue('literature', 'literature.importPapers', {
      origin: 'Zotero',
      papers: [
        { doi: '10.1/A', title: 'A', year: 2024, authors: ['X'] },
        { title: 'New paper', year: 2023, authors: ['Y'] },
      ],
    })
    await runner.tick()

    const imported = runner.list().find((j) => j.type === 'literature.importPapers')
    expect(imported?.status).toBe('succeeded')
    expect(project.sqlite.prepare('select count(*) c from lit_papers').get()).toEqual({ c: 2 })
    const process = runner.list().find((j) => j.type === 'literature.process')
    expect((process?.input as { paperIds?: string[] } | undefined)?.paperIds).toHaveLength(2)
  })
})
