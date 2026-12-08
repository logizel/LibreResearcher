// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Evidence } from '../src/screens/Evidence'

function fakeApp(answer: (channel: string, arg: unknown) => unknown) {
  window.libre = {
    invoke: vi.fn(async (channel: string, arg?: unknown) =>
      answer(channel, arg),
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

    expect(await screen.findByText(/No included papers yet/)).toBeTruthy()
  })
})
