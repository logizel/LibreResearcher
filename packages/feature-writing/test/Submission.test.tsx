// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Submission } from '../src/screens/Submission'
import { VENUE_PRESETS } from '../src/venues'

const answers: Record<string, unknown> = {
  'finalChecks.latest': {
    id: 'job_1',
    ok: false,
    stale: false,
    createdAt: 1,
    results: [
      {
        check: 'claim',
        ok: false,
        detail: '2 of 3 claims are not supported yet.',
        items: ['Results: "A" is failed'],
        open: [{ key: 'k1', text: 'Results: "B" is unsure' }],
      },
      { check: 'prose', ok: true, detail: 'All read.', items: [], open: [] },
    ],
  },
  'venue.get': { profile: VENUE_PRESETS.neurips, saved: true },
  'paper.get': { title: '', authors: [], projectName: 'my project' },
  'exports.list': [],
}

function open() {
  const calls: { name: string; input: unknown }[] = []
  window.libre = {
    invoke: vi.fn(async (channel: string, arg?: unknown) => {
      if (channel !== 'feature:call') return []
      const { name, input } = arg as { name: string; input: unknown }
      calls.push({ name, input })
      return answers[name] ?? { ok: true }
    }) as unknown as LibreApi['invoke'],
    on: () => () => {},
  }
  render(
    <MemoryRouter>
      <Submission />
    </MemoryRouter>,
  )
  return calls
}
afterEach(cleanup)

describe('submission screen', () => {
  it('accepts an open item only with a reason, and never a failed one', async () => {
    const calls = open()
    expect(await screen.findByText('Statements have a source')).toBeTruthy()
    const buttons = screen.getAllByRole('button', { name: /^Accept with a reason/ })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0] as HTMLElement)
    const save = screen.getByRole('button', { name: 'Accept' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Why is this right/), {
      target: { value: 'Section 3 of the paper says this.' },
    })
    fireEvent.click(save)
    await waitFor(() =>
      expect(calls).toContainEqual({
        name: 'finalChecks.accept',
        input: { check: 'claim', key: 'k1', reason: 'Section 3 of the paper says this.' },
      }),
    )
  })

  it('saves the title and one author per line', async () => {
    const calls = open()
    fireEvent.click(await screen.findByRole('tab', { name: 'Paper details' }))
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Qubits' } })
    fireEvent.change(screen.getByLabelText(/Authors/), {
      target: { value: 'Ada Lovelace (Engines)\n\nAlan Turing' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save paper details' }))
    await waitFor(() =>
      expect(calls).toContainEqual({
        name: 'paper.save',
        input: { title: 'Qubits', authors: ['Ada Lovelace (Engines)', 'Alan Turing'] },
      }),
    )
  })

  it('warns on the export tab when the venue has its own style files', async () => {
    open()
    fireEvent.click(await screen.findByRole('tab', { name: 'Export' }))
    expect(await screen.findByText(/official NeurIPS style/)).toBeTruthy()
  })
})
