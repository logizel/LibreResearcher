// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Evidence } from '../src/screens/Evidence'

function fakeApp(answer: (channel: string, arg: unknown) => unknown) {
  const invoke = vi.fn(async (channel: string, arg?: unknown) => {
    const given = answer(channel, arg)
    return given === undefined && channel === 'jobs:list' ? [] : given
  })
  window.libre = {
    invoke: invoke as unknown as LibreApi['invoke'],
    on: () => () => {},
  }
  return invoke
}

const paper = (over: Record<string, unknown> = {}) => ({
  paperId: 'pap_1',
  title: 'A',
  cells: [],
  pdfStatus: null,
  pdfError: null,
  ...over,
})

/** An app whose evidence table holds `papers` and whose job list holds `jobs`. */
function appWith(papers: unknown[], jobs: unknown[] = []) {
  return fakeApp((channel, arg) => {
    if (channel === 'jobs:list') return jobs
    if (channel === 'feature:call' && (arg as { name: string }).name === 'evidence.list') {
      return { papers }
    }
    return undefined
  })
}

const renderEvidence = () =>
  render(
    <MemoryRouter>
      <Evidence />
    </MemoryRouter>,
  )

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

  it('offers to extract evidence for included papers with no confirmed cell', async () => {
    const invoke = appWith([
      paper(),
      paper({
        paperId: 'pap_2',
        title: 'B',
        pdfStatus: 'failed',
        pdfError: 'No free PDF was found',
      }),
    ])
    renderEvidence()

    expect(await screen.findByText(/2 included papers have no confirmed evidence yet/)).toBeTruthy()
    expect(screen.getByText('Its PDF has not been read yet.')).toBeTruthy()
    expect(
      screen.getByText(/Its PDF could not be read: No free PDF was found\. Add the PDF by hand/),
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Extract evidence' }))
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('jobs:enqueue', {
        module: 'literature',
        type: 'literature.extract',
        input: {},
      }),
    )
  })

  it('says what the extraction is doing instead of offering a second one', async () => {
    const job = (status: string) => ({ id: 'job_1', type: 'literature.extract', status })
    appWith([paper()], [job('running')])
    renderEvidence()
    expect(await screen.findByText(/reading the PDFs and extracting the evidence/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Extract evidence' })).toBeNull()

    cleanup()
    appWith([paper()], [job('waiting_approval')])
    renderEvidence()
    expect(await screen.findByText(/wait for your approval/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Extract evidence' })).toBeNull()
  })

  it('offers nothing when every included paper has confirmed evidence', async () => {
    appWith([
      paper({
        pdfStatus: 'ok',
        cells: [
          { paperId: 'pap_1', column: 'method', value: 'GNN', passageId: 'pas_1', confirmed: true },
        ],
      }),
    ])
    renderEvidence()
    expect(await screen.findByRole('link', { name: 'GNN' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Extract evidence' })).toBeNull()
    expect(screen.queryByText(/no confirmed evidence yet/)).toBeNull()
  })
})
