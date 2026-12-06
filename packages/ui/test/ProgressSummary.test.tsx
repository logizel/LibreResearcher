import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProgressSummary, readProgressData } from '../src/index'

afterEach(cleanup)

describe('readProgressData', () => {
  it('reads every field', () => {
    expect(
      readProgressData({
        source: 'arxiv',
        paper: { title: 'Attention is all you need' },
        experiment: 'baseline, seed 1',
        done: 3,
        total: 8,
      }),
    ).toEqual({
      source: 'arxiv',
      paper: { title: 'Attention is all you need' },
      experiment: 'baseline, seed 1',
      done: 3,
      total: 8,
    })
  })

  it('keeps the good fields when others are wrong or unknown', () => {
    expect(
      readProgressData({ source: 'not-a-source', paper: { title: 'P' }, extra: 1, done: -1 }),
    ).toEqual({ paper: { title: 'P' } })
  })

  it('shows a count only as a sensible pair', () => {
    // Python setup sends bytes as `total` with no `done`.
    expect(readProgressData({ stage: 'download-uv', received: 10, total: 2_000_000 })).toEqual({})
    expect(readProgressData({ done: 9, total: 8 })).toEqual({})
    expect(readProgressData({ done: 1.5, total: 8 })).toEqual({})
    expect(readProgressData({ done: 0, total: 0 })).toEqual({ done: 0, total: 0 })
  })

  it('reads anything that is not an object as no data', () => {
    for (const data of [undefined, null, 'x', 3, ['arxiv']])
      expect(readProgressData(data)).toEqual({})
    expect(readProgressData({ paper: { title: '  ' }, experiment: '' })).toEqual({})
  })
})

describe('ProgressSummary', () => {
  it('shows the message, source, paper and count', () => {
    render(
      <ProgressSummary
        latest={{
          message: 'Searching',
          data: { source: 'semanticscholar', paper: { title: 'A paper' }, done: 3, total: 8 },
        }}
      />,
    )
    const now = screen.getByRole('status', { name: 'Progress now' })
    expect(now.textContent).toContain('Searching')
    expect(screen.getByText('Semantic Scholar')).toBeTruthy()
    expect(screen.getByText('A paper')).toBeTruthy()
    expect(screen.getByText('3 of 8')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: '3 of 8' })).toBeTruthy()
  })

  it('shows only the message without data', () => {
    render(<ProgressSummary latest={{ message: 'Planning' }} />)
    expect(screen.getByRole('status').textContent).toBe('Planning')
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('shows nothing before the first event', () => {
    const { container } = render(<ProgressSummary />)
    expect(container.textContent).toBe('')
  })
})
