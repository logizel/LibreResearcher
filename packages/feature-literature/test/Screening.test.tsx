// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Screening } from '../src/screens/Screening'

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

const paper = (id: string, title: string, included: boolean | null, reason?: string) => ({
  paper: { id, title, year: 2024, authors: [], sources: ['openalex'] },
  included,
  pdfStatus: null,
  ...(reason
    ? { agent: { paperId: id, decision: 'include' as const, reason, by: 'agent' as const } }
    : {}),
})

describe('screening screen', () => {
  it('shows the agent suggestion and lets the researcher decide', async () => {
    const { calls } = fakeApp((channel, arg) => {
      if (channel === 'jobs:list') return []
      if (channel === 'feature:call') {
        const call = arg as { name: string }
        if (call.name === 'papers.list') {
          return { papers: [paper('pap_1', 'A', null, 'Uses graphs')], searchLog: [] }
        }
      }
      return undefined
    })

    render(
      <MemoryRouter>
        <Screening />
      </MemoryRouter>,
    )

    expect(await screen.findByText(/Uses graphs/)).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Exclude A' }))
    await vi.waitFor(() =>
      expect(
        calls.some(
          ([channel, arg]) =>
            channel === 'feature:call' && (arg as { name: string }).name === 'papers.decide',
        ),
      ).toBe(true),
    )
  })

  it('filters to undecided papers and can start the screening agent', async () => {
    const { calls } = fakeApp((channel, arg) => {
      if (channel === 'jobs:list') return []
      if (channel === 'feature:call') {
        const call = arg as { name: string }
        if (call.name === 'papers.list') {
          return {
            papers: [paper('pap_1', 'Kept', true), paper('pap_2', 'Waiting', null)],
            searchLog: [],
          }
        }
      }
      return undefined
    })

    render(
      <MemoryRouter>
        <Screening />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Kept')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Undecided/ }))
    expect(screen.queryByText('Kept')).toBeNull()
    expect(screen.getByText('Waiting')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Screen papers' }))
    await vi.waitFor(() =>
      expect(calls).toContainEqual([
        'jobs:enqueue',
        { module: 'literature', type: 'literature.screen', input: {} },
      ]),
    )
  })

  it('cannot start the screening agent when every paper is decided', async () => {
    fakeApp((channel, arg) => {
      if (channel === 'jobs:list') return []
      if (channel === 'feature:call' && (arg as { name: string }).name === 'papers.list') {
        return { papers: [paper('pap_1', 'Kept', true)], searchLog: [] }
      }
      return undefined
    })

    render(
      <MemoryRouter>
        <Screening />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Kept')).toBeTruthy()
    const button = screen.getByRole('button', { name: 'Screen papers' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })
})
