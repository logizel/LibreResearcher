// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Evidence } from '../src/screens/Evidence'

function fakeApp(answer: (channel: string, arg: unknown) => unknown) {
  window.libre = {
    invoke: vi.fn(async (channel: string, arg?: unknown) =>
      channel === 'jobs:list' ? [] : answer(channel, arg),
    ) as unknown as LibreApi['invoke'],
    on: () => () => {},
  }
}

afterEach(cleanup)

describe('evidence screen', () => {
  it('links each cell to its passage and marks suggestions', async () => {
    fakeApp((channel, arg) => {
      if (channel === 'feature:call') {
        const call = arg as { name: string }
        if (call.name === 'evidence.list') {
          return {
            papers: [
              {
                paperId: 'pap_1',
                title: 'A',
                cells: [
                  {
                    paperId: 'pap_1',
                    column: 'method',
                    value: 'GNN',
                    passageId: 'pas_1',
                    confirmed: true,
                  },
                  {
                    paperId: 'pap_1',
                    column: 'dataset',
                    value: 'Cora',
                    passageId: 'pas_2',
                    confirmed: false,
                  },
                ],
              },
            ],
          }
        }
      }
      return undefined
    })

    render(
      <MemoryRouter>
        <Evidence />
      </MemoryRouter>,
    )

    const method = await screen.findByRole('link', { name: 'GNN' })
    expect(method.getAttribute('href')).toBe('/literature/paper/pap_1?passage=pas_1')
    expect(screen.getByText('suggested')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Cora' }).getAttribute('href')).toBe(
      '/literature/paper/pap_1?passage=pas_2',
    )
  })

  it('asks for a screening run when nothing is included', async () => {
    fakeApp((channel, arg) => {
      if (channel === 'feature:call') {
        const call = arg as { name: string }
        if (call.name === 'evidence.list') return { papers: [] }
      }
      return undefined
    })

    render(
      <MemoryRouter>
        <Evidence />
      </MemoryRouter>,
    )

    expect(await screen.findAllByText(/No included papers yet/)).not.toHaveLength(0)
  })

  it('confirms a suggested cell and starts the evidence agent for papers without cells', async () => {
    const calls: unknown[][] = []
    window.libre = {
      invoke: vi.fn(async (channel: string, arg?: unknown) => {
        calls.push([channel, arg])
        if (channel === 'jobs:list') return []
        if (channel === 'feature:call' && (arg as { name: string }).name === 'evidence.list') {
          return {
            papers: [
              {
                paperId: 'pap_1',
                title: 'A',
                text: 'abstract',
                cells: [
                  {
                    paperId: 'pap_1',
                    column: 'method',
                    value: 'GNN',
                    passageId: 'pas_1',
                    confirmed: false,
                    quote: 'We train a graph neural network.',
                  },
                ],
              },
              { paperId: 'pap_2', title: 'B', text: 'none', cells: [] },
            ],
            quotes: { pas_1: { page: 0, text: 'We train a graph neural network.' } },
          }
        }
        return undefined
      }) as unknown as LibreApi['invoke'],
      on: () => () => {},
    }

    render(
      <MemoryRouter>
        <Evidence />
      </MemoryRouter>,
    )

    // The passage is on the page, next to the button, and there is no way to confirm it unseen.
    expect(await screen.findByText(/We train a graph neural network/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Confirm all/ })).toBeNull()
    expect(screen.getByText(/1 of 1 papers with evidence rests? only on an abstract/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Method: GNN' }))
    await vi.waitFor(() =>
      expect(calls).toContainEqual([
        'feature:call',
        {
          module: 'literature',
          name: 'evidence.confirm',
          input: { paperId: 'pap_1', column: 'method' },
        },
      ]),
    )
    expect(screen.getByText('Abstract only')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Extract for 1 more papers/ }))
    await vi.waitFor(() =>
      expect(calls).toContainEqual([
        'jobs:enqueue',
        { module: 'literature', type: 'literature.evidence', input: {} },
      ]),
    )
  })
})
