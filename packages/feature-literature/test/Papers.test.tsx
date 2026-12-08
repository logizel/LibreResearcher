// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Papers } from '../src/screens/Papers'

function fakeApp(answer: (channel: string, arg: unknown) => unknown) {
  const calls: unknown[][] = []
  window.libre = {
    invoke: vi.fn(async (channel: string, arg?: unknown) => {
      calls.push([channel, arg])
      return answer(channel, arg)
    }) as unknown as LibreApi['invoke'],
    on: () => () => {},
  }
  return { calls }
}

afterEach(cleanup)

const row = {
  paper: {
    id: 'pap_00000000-0000-4000-8000-000000000001',
    title: 'Graph methods',
    year: 2024,
    authors: ['Ada'],
    sources: ['openalex', 'arxiv'],
  },
  included: null,
  pdfStatus: 'ok',
  agent: {
    paperId: 'pap_00000000-0000-4000-8000-000000000001',
    decision: 'include',
    reason: 'On topic',
    by: 'agent',
  },
}

describe('papers screen', () => {
  it('lists papers, their sources and their PDF state', async () => {
    fakeApp((channel, arg) => {
      if (channel === 'jobs:list') return []
      if (channel === 'feature:call') {
        const call = arg as { name: string }
        if (call.name === 'papers.list') {
          return {
            papers: [row],
            searchLog: [{ source: 'openalex', query: 'graph', resultCount: 12, ts: 1 }],
          }
        }
      }
      return undefined
    })

    render(
      <MemoryRouter>
        <Papers />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Papers' })).toBeTruthy()
    expect(await screen.findByRole('link', { name: 'Graph methods' })).toBeTruthy()
    expect(screen.getAllByText(/OpenAlex/).length).toBeGreaterThan(0)
    expect(within(screen.getByRole('list', { name: 'Papers' })).getByText('PDF read')).toBeTruthy()
    expect(screen.getByText('12 results')).toBeTruthy()
  })

  it('includes a paper when the researcher clicks Include', async () => {
    const { calls } = fakeApp((channel, arg) => {
      if (channel === 'jobs:list') return []
      if (channel === 'feature:call') {
        const call = arg as { name: string }
        if (call.name === 'papers.list') {
          return {
            papers: [
              {
                paper: { id: 'pap_1', title: 'A', year: 2024, authors: [], sources: ['openalex'] },
                included: null,
                pdfStatus: null,
              },
            ],
            searchLog: [],
          }
        }
      }
      return undefined
    })

    render(
      <MemoryRouter>
        <Papers />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Include A' }))
    await vi.waitFor(() =>
      expect(
        calls.some(
          ([channel, arg]) =>
            channel === 'feature:call' && (arg as { name: string }).name === 'papers.decide',
        ),
      ).toBe(true),
    )
  })

  it('starts the search from the open project', async () => {
    const { calls } = fakeApp((channel) => {
      if (channel === 'jobs:list') return []
      if (channel === 'project:current') {
        return {
          id: 'proj_1',
          name: 'P',
          topic: 'graphs',
          venue: 'Conf',
          yearFrom: 2020,
          yearTo: 2024,
        }
      }
      if (channel === 'feature:call') return { papers: [], searchLog: [] }
      return undefined
    })

    render(
      <MemoryRouter>
        <Papers />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Plan search' }))
    await vi.waitFor(() =>
      expect(calls).toContainEqual([
        'jobs:enqueue',
        {
          module: 'literature',
          type: 'literature.plan',
          input: { topic: 'graphs', venue: 'Conf', yearFrom: 2020, yearTo: 2024 },
        },
      ]),
    )
  })
})
