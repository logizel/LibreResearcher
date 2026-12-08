// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Home } from '../src/screens/Home'
import type { IdeasOverview } from '../src/types'

afterEach(cleanup)

const gapId = 'gap_00000000-0000-4000-8000-000000000001'
const passageId = 'pas_00000000-0000-4000-8000-000000000001'
const overview: IdeasOverview = {
  gaps: [
    {
      id: gapId as never,
      kind: 'empty_cell',
      description: 'Nobody tried attention on low-resource pairs',
      evidence: [passageId as never],
      proposedBy: { providerId: 'p', modelId: 'm' },
      score: 4.5,
      reviews: [],
    },
  ],
  debates: [
    {
      map: {
        gapId: gapId as never,
        arguments: [
          { gapId: gapId as never, role: 'advocate', claim: 'It matters', supports: [] },
          { gapId: gapId as never, role: 'skeptic', claim: 'Too small', supports: [], attacks: 0 },
        ],
      },
      priorWork: ['Some paper (2020)'],
    },
  ],
  chosenGapId: null,
  passages: {
    [passageId]: { paperId: 'pap_1' as never, page: 3, text: 'x', cite: 'Najm et al. 2026' },
  },
}

describe('ideas home screen', () => {
  it('shows gaps as argument maps and answers the pending approval with the pick', async () => {
    const calls: unknown[][] = []
    window.libre = {
      invoke: vi.fn(async (channel: string, arg?: unknown) => {
        calls.push([channel, arg])
        if (channel === 'feature:call') return overview
        if (channel === 'approvals:list') {
          return [
            {
              id: 'apr_1',
              kind: 'chosen_gap',
              status: 'pending',
              payload: { gapId, gaps: [{ id: gapId }] },
            },
          ]
        }
        return []
      }) as unknown as LibreApi['invoke'],
      on: () => () => {},
    }
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Ideas' })).toBeTruthy()
    expect(await screen.findByText('Nobody tried attention on low-resource pairs')).toBeTruthy()
    expect(screen.getByText('Too small')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Najm et al. 2026 · p. 3' })).toBeTruthy()

    fireEvent.click(await screen.findByRole('button', { name: 'Choose this gap' }))
    await vi.waitFor(() =>
      expect(calls).toContainEqual([
        'approvals:respond',
        { id: 'apr_1', decision: 'approved', value: { gapId } },
      ]),
    )
  })
})
