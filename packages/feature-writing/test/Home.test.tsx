// @vitest-environment jsdom
import type { IpcEvents, LibreApi, SectionId } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { countAiHighlightsInDoc } from '../src/editor/extensions'
import { Home } from '../src/screens/Home'

const SEC_1 = 'sec_00000000-0000-4000-8000-000000000001' as SectionId
const SEC_2 = 'sec_00000000-0000-4000-8000-000000000002' as SectionId
const CLM_1 = 'clm_00000000-0000-4000-8000-000000000001'

interface FakeSectionRecord {
  id: SectionId
  title: string
  order: number
  gapId: null
  createdAt: number
  updatedAt: number
  versions: { id: string; sectionId: SectionId; version: number; doc: unknown; createdAt: number }[]
  claims: {
    id: string
    sectionId: SectionId
    text: string
    passageIds: string[]
    runIds: string[]
    status: 'unchecked' | 'supported' | 'unsure' | 'failed'
  }[]
}

function createSampleDoc(aiText = 'AI draft: Transformer summary.', claimStatus = 'unchecked') {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            marks: [{ type: 'aiHighlight' }],
            text: aiText,
          },
        ],
      },
      {
        type: 'claimBlock',
        attrs: {
          claimId: CLM_1,
          text: 'Prior work reports "achieves 28.4 BLEU".',
          passageIds: [fixtures.passages[1].id],
          runIds: [fixtures.runs[0].id],
          status: claimStatus,
        },
      },
    ],
  }
}

function installFakeWritingApi(initialSections: FakeSectionRecord[] = []) {
  const sections = new Map(initialSections.map((s) => [s.id, structuredClone(s)]))
  const listeners = new Map<string, Set<(payload: never) => void>>()
  const featureCalls: { name: string; input: unknown }[] = []

  const emit = <K extends keyof IpcEvents>(channel: K, payload: IpcEvents[K]) => {
    for (const cb of listeners.get(channel) ?? []) cb(payload as never)
  }

  const invoke = vi.fn(async (channel: string, arg?: unknown) => {
    if (channel !== 'feature:call') return []
    const { name, input } = arg as { module: string; name: string; input?: unknown }
    featureCalls.push({ name, input })

    switch (name) {
      case 'sections.list':
        return [...sections.values()].map((s) => ({
          id: s.id,
          title: s.title,
          order: s.order,
          gapId: s.gapId,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          latestVersion: s.versions[0]?.version ?? 0,
          claimCount: s.claims.length,
        }))

      case 'sections.get': {
        const { sectionId } = input as { sectionId: SectionId }
        const sec = sections.get(sectionId)
        if (!sec) throw new Error(`Section "${sectionId}" not found`)
        return {
          section: {
            id: sec.id,
            title: sec.title,
            order: sec.order,
            gapId: sec.gapId,
            createdAt: sec.createdAt,
            updatedAt: sec.updatedAt,
          },
          latestVersion: sec.versions[0] ?? null,
          versions: sec.versions,
          claims: sec.claims,
          checkResults: [],
        }
      }

      case 'sections.seedDemo': {
        if (!sections.has(SEC_1)) {
          sections.set(SEC_1, {
            id: SEC_1,
            title: 'Results (Sample)',
            order: 1,
            gapId: null,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
            versions: [
              {
                id: `${SEC_1}:v1`,
                sectionId: SEC_1,
                version: 1,
                doc: createSampleDoc(),
                createdAt: 1_700_000_000_000,
              },
            ],
            claims: [
              {
                id: CLM_1,
                sectionId: SEC_1,
                text: 'Prior work reports "achieves 28.4 BLEU".',
                passageIds: [fixtures.passages[1].id],
                runIds: [fixtures.runs[0].id],
                status: 'supported',
              },
            ],
          })
          emit('data:changed', { module: 'writing', topic: 'sections' })
        }
        return { sectionId: SEC_1, seeded: true }
      }

      case 'sections.save': {
        const payload = input as {
          sectionId?: SectionId
          title: string
          doc: unknown
          claims: { id?: string; text: string; passageIds: string[]; runIds: string[] }[]
        }
        const id = payload.sectionId ?? SEC_2
        const existing = sections.get(id)
        const nextVersion = (existing?.versions[0]?.version ?? 0) + 1
        const versionRow = {
          id: `${id}:v${nextVersion}`,
          sectionId: id,
          version: nextVersion,
          doc: payload.doc,
          createdAt: 1_700_000_000_000 + nextVersion * 1000,
        }
        const updated: FakeSectionRecord = {
          id,
          title: payload.title,
          order: existing?.order ?? sections.size + 1,
          gapId: null,
          createdAt: existing?.createdAt ?? 1_700_000_000_000,
          updatedAt: versionRow.createdAt,
          versions: [versionRow, ...(existing?.versions ?? [])],
          claims: payload.claims.map((c, idx) => ({
            id: c.id ?? `clm_00000000-0000-4000-8000-0000000000${idx + 2}`,
            sectionId: id,
            text: c.text,
            passageIds: c.passageIds,
            runIds: c.runIds,
            status: 'unchecked',
          })),
        }
        sections.set(id, updated)
        emit('data:changed', { module: 'writing', topic: 'sections' })
        return { sectionId: id, version: nextVersion, claimIds: updated.claims.map((c) => c.id) }
      }

      case 'claims.evidence':
        return {
          papers: fixtures.papers,
          passages: fixtures.passages.filter((p) => !p.hiddenTextFlag),
          runs: fixtures.runs,
        }

      default:
        throw new Error(`Unexpected query ${name}`)
    }
  })

  window.libre = {
    invoke: invoke as unknown as LibreApi['invoke'],
    on(channel, cb) {
      const set = listeners.get(channel) ?? new Set()
      listeners.set(channel, set)
      set.add(cb as never)
      return () => set.delete(cb as never)
    },
  }

  return { featureCalls, sections, emit }
}

afterEach(cleanup)

function renderHome() {
  return render(
    <MemoryRouter>
      <Home />
    </MemoryRouter>,
  )
}

describe('writing editor screen', () => {
  it('renders heading, empty state, and loads the sample section with claims and AI highlight', async () => {
    installFakeWritingApi()
    renderHome()

    expect(screen.getByRole('heading', { name: 'Writing' })).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByText(/No sections yet/)).toBeTruthy()
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load sample section' }))
    })

    await waitFor(() => {
      expect(screen.getByDisplayValue('Results (Sample)')).toBeTruthy()
    })
    expect(screen.getByText('AI draft: Transformer summary.')).toBeTruthy()
    expect(document.querySelector('[data-wr-ai-highlight="true"]')).toBeTruthy()
    // Synced status from backend query (`supported`) overrides stale node attr (`unchecked`).
    const claimNode = document.querySelector(`[data-claim-id="${CLM_1}"]`)
    expect(claimNode?.getAttribute('data-claim-status')).toBe('supported')
    // Chips name the paper and page, not the passage id.
    expect(screen.getAllByText('Vaswani et al. 2017 · p. 8').length).toBeGreaterThan(0)
  })

  it('saves title edits through sections.save and increments version', async () => {
    const api = installFakeWritingApi([
      {
        id: SEC_1,
        title: 'Introduction',
        order: 1,
        gapId: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
        versions: [
          {
            id: `${SEC_1}:v1`,
            sectionId: SEC_1,
            version: 1,
            doc: createSampleDoc(),
            createdAt: 1_700_000_000_000,
          },
        ],
        claims: [
          {
            id: CLM_1,
            sectionId: SEC_1,
            text: 'Prior work reports "achieves 28.4 BLEU".',
            passageIds: [fixtures.passages[1].id],
            runIds: [fixtures.runs[0].id],
            status: 'unchecked',
          },
        ],
      },
    ])
    renderHome()

    await waitFor(() => {
      expect(screen.getByDisplayValue('Introduction')).toBeTruthy()
    })

    const titleInput = screen.getByLabelText('Section title')
    fireEvent.change(titleInput, { target: { value: 'Introduction Revised' } })
    expect(screen.getByText('Unsaved changes')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })

    await waitFor(() => {
      expect(screen.getByText('Saved version v2.')).toBeTruthy()
    })

    const saveCall = api.featureCalls.find((c) => c.name === 'sections.save')
    expect(saveCall?.input).toMatchObject({
      sectionId: SEC_1,
      title: 'Introduction Revised',
      claims: [{ id: CLM_1, text: 'Prior work reports "achieves 28.4 BLEU".' }],
    })
  })

  it('accepts AI-highlighted text, removes the highlight mark, and saves the accepted document', async () => {
    const api = installFakeWritingApi([
      {
        id: SEC_1,
        title: 'Results',
        order: 1,
        gapId: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
        versions: [
          {
            id: `${SEC_1}:v1`,
            sectionId: SEC_1,
            version: 1,
            doc: createSampleDoc('AI generated sentence.'),
            createdAt: 1_700_000_000_000,
          },
        ],
        claims: [],
      },
    ])
    renderHome()

    await waitFor(() => {
      expect(document.querySelector('[data-wr-ai-highlight="true"]')).toBeTruthy()
    })

    const acceptBtn = screen.getByRole('button', { name: /Accept AI text/ })
    await act(async () => {
      fireEvent.click(acceptBtn)
    })

    expect(document.querySelector('[data-wr-ai-highlight="true"]')).toBeNull()
    expect(screen.getByText('AI generated sentence.')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })

    await waitFor(() => {
      expect(screen.getByText('Saved version v2.')).toBeTruthy()
    })
    const saveCall = api.featureCalls.find((c) => c.name === 'sections.save')
    const savedDoc = (saveCall?.input as { doc: unknown })?.doc as Parameters<
      typeof countAiHighlightsInDoc
    >[0]
    expect(countAiHighlightsInDoc(savedDoc)).toBe(0)
  })

  it('guards against overwriting unsaved changes when switching sections', async () => {
    installFakeWritingApi([
      {
        id: SEC_1,
        title: 'Section One',
        order: 1,
        gapId: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
        versions: [
          {
            id: `${SEC_1}:v1`,
            sectionId: SEC_1,
            version: 1,
            doc: {
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }],
            },
            createdAt: 1_700_000_000_000,
          },
        ],
        claims: [],
      },
      {
        id: SEC_2,
        title: 'Section Two',
        order: 2,
        gapId: null,
        createdAt: 1_700_000_001_000,
        updatedAt: 1_700_000_001_000,
        versions: [
          {
            id: `${SEC_2}:v1`,
            sectionId: SEC_2,
            version: 1,
            doc: {
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Two' }] }],
            },
            createdAt: 1_700_000_001_000,
          },
        ],
        claims: [],
      },
    ])
    renderHome()

    await waitFor(() => {
      expect(screen.getByDisplayValue('Section One')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Section title'), {
      target: { value: 'Section One Edited' },
    })

    fireEvent.click(screen.getByRole('button', { name: /Section Two/ }))
    expect(screen.getByText(/unsaved changes in the current section/i)).toBeTruthy()
    expect(screen.getByDisplayValue('Section One Edited')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Discard & switch' }))
    })
    await waitFor(() => {
      expect(screen.getByDisplayValue('Section Two')).toBeTruthy()
    })
  })

  it('views an older version read-only and restores it as a new version', async () => {
    const v1Doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Original v1 prose.' }] }],
    }
    const v2Doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Newer v2 prose.' }] }],
    }
    const api = installFakeWritingApi([
      {
        id: SEC_1,
        title: 'Methods',
        order: 1,
        gapId: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_002_000,
        versions: [
          {
            id: `${SEC_1}:v2`,
            sectionId: SEC_1,
            version: 2,
            doc: v2Doc,
            createdAt: 1_700_000_002_000,
          },
          {
            id: `${SEC_1}:v1`,
            sectionId: SEC_1,
            version: 1,
            doc: v1Doc,
            createdAt: 1_700_000_000_000,
          },
        ],
        claims: [],
      },
    ])
    renderHome()

    await waitFor(() => {
      expect(screen.getByText('Newer v2 prose.')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'View' }))
    expect(screen.getByText(/Viewing historical version v1 \(read-only\)/)).toBeTruthy()
    expect(screen.getByText('Original v1 prose.')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restore as new version' }))
    })

    await waitFor(() => {
      expect(screen.getByText('Restored v1 as v3.')).toBeTruthy()
    })
    const saveCall = api.featureCalls.find((c) => c.name === 'sections.save')
    expect(saveCall?.input).toMatchObject({ sectionId: SEC_1, title: 'Methods', doc: v1Doc })
    expect(api.sections.get(SEC_1)?.versions.map((v) => v.version)).toEqual([3, 2, 1])
  })
})
