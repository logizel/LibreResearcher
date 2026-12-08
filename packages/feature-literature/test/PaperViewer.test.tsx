// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PaperViewer } from '../src/screens/PaperViewer'

vi.mock('../src/pdf/worker', () => ({ pdfWorkerUrl: 'worker.js' }))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getViewport: () => ({ width: 600, height: 800 }),
        render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
      }),
    }),
  }),
}))

afterEach(cleanup)

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/literature/paper/:id" element={<PaperViewer />} />
      </Routes>
    </MemoryRouter>,
  )
}

const PAPER = { id: 'pap_1', title: 'Graphs', year: 2024, authors: ['Ada'], sources: ['openalex'] }

describe('paper viewer', () => {
  it('shows the passage page and its highlight', async () => {
    window.libre = {
      invoke: vi.fn(async (channel: string, arg?: unknown) => {
        if (channel === 'feature:call' && (arg as { name: string }).name === 'paper.get') {
          return { paper: PAPER, hasPdf: true }
        }
        if (channel === 'feature:call') {
          return {
            data: new Uint8Array([37, 80, 68, 70]),
            passage: {
              id: 'pas_1',
              paperId: 'pap_1',
              text: 'Graph',
              page: 1,
              bbox: [0, 400, 600, 800],
              kind: 'text',
              hiddenTextFlag: false,
            },
          }
        }
        return undefined
      }) as unknown as LibreApi['invoke'],
      on: () => () => {},
    }

    renderAt('/literature/paper/pap_1?passage=pas_1')

    expect(await screen.findByText('Page 1 of 1')).toBeTruthy()
    await vi.waitFor(() => {
      expect(document.querySelector('.lit-viewer__highlight')).toBeTruthy()
    })
    const highlight = document.querySelector<HTMLDivElement>('.lit-viewer__highlight')
    expect(highlight).toBeTruthy()
    expect(highlight?.style.left).toBe('0%')
    expect(highlight?.style.top).toBe('0%')
    expect(highlight?.style.width).toBe('100%')
    expect(highlight?.style.height).toBe('50%')
  })

  it('explains when no PDF is stored', async () => {
    window.libre = {
      invoke: vi.fn(async (channel: string, arg?: unknown) => {
        if (channel === 'feature:call' && (arg as { name: string }).name === 'paper.get') {
          return { paper: { ...PAPER, abstract: 'We study graphs.' }, hasPdf: false }
        }
        return undefined
      }) as unknown as LibreApi['invoke'],
      on: () => () => {},
    }

    renderAt('/literature/paper/pap_1')

    expect((await screen.findByRole('alert')).textContent).toMatch(/no pdf/i)
    expect(screen.getByText('We study graphs.')).toBeTruthy()
  })
})
