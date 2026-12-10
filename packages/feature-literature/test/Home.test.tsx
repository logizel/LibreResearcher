// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Home } from '../src/screens/Home'
import type { LiteratureOverview } from '../src/types'

// How to test a screen: the first line of this file gives the test a browser page.
afterEach(cleanup)

const overview: LiteratureOverview = {
  papers: 1742,
  undecided: 1642,
  included: 72,
  excluded: 28,
  withPdf: 5,
  includedWithText: 4,
  evidence: { suggested: 0, confirmed: 0, papers: 0 },
  chatMessages: 2,
}

describe('literature home screen', () => {
  it('shows its title, the counts, the next step and links to the screens', async () => {
    window.libre = {
      invoke: vi.fn(async (channel: string) =>
        channel === 'feature:call' ? overview : undefined,
      ) as unknown as LibreApi['invoke'],
      on: () => () => {},
    }
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Literature' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Papers' })).toBeTruthy()
    expect(await screen.findByText('1,742')).toBeTruthy()
    expect(screen.getByText('Extract evidence')).toBeTruthy()
    expect(screen.getByText(/72 included papers have no evidence yet/)).toBeTruthy()
  })

  it('points a new project to its first search', async () => {
    const empty: LiteratureOverview = {
      ...overview,
      papers: 0,
      undecided: 0,
      included: 0,
      excluded: 0,
      withPdf: 0,
      includedWithText: 0,
      chatMessages: 0,
    }
    window.libre = {
      invoke: vi.fn(async (channel: string) =>
        channel === 'feature:call' ? empty : undefined,
      ) as unknown as LibreApi['invoke'],
      on: () => () => {},
    }
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Find papers')).toBeTruthy()
  })
})
