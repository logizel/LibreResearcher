import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AgentTask,
  AssistantMessage,
  CodeBlock,
  formatElapsed,
  LoadingState,
  PixelLoader,
  parseDiff,
  plainText,
  StreamingText,
  splitCitations,
  ThinkingTrace,
} from '../src/index'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const PAS1 = 'pas_00000000-0000-4000-8000-000000000001'
const PAS2 = 'pas_00000000-0000-4000-8000-000000000002'
const PAS9 = 'pas_00000000-0000-4000-8000-000000000009'

describe('LoadingState', () => {
  it('formats elapsed time like the original', () => {
    expect(formatElapsed(4200)).toBe('4.2s')
    expect(formatElapsed(17 * 60_000 + 59_100)).toBe('17m 59.1s')
    expect(formatElapsed(-5)).toBe('0.0s')
  })

  it('shows its label as a status and counts up from `since`', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    render(<LoadingState label="Searching 8 sources" since={7_000} />)
    const status = screen.getByRole('status')
    expect(status.textContent).toContain('Searching 8 sources')
    expect(status.textContent).toContain('3.0s')
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(status.textContent).toContain('4.0s')
    expect(status.hasAttribute('data-lr-loading')).toBe(true)
  })

  it('can hide the timer', () => {
    render(<LoadingState label="Loading papers" timer={false} />)
    expect(screen.getByRole('status').textContent).toBe('Loading papers')
  })

  it('draws nine cells, and the orbit leaves the middle one still', () => {
    const { container } = render(<PixelLoader variant="orbit" />)
    const cells = container.querySelectorAll('.lr-pixel')
    expect(cells).toHaveLength(9)
    expect((cells[4] as HTMLElement).style.animation).toBe('none')
    expect((cells[0] as HTMLElement).style.animation).toContain('lr-pixel-on')
  })

  it('is decoration unless it has a label', () => {
    render(<PixelLoader />)
    expect(screen.queryByRole('img')).toBeNull()
    cleanup()
    render(<PixelLoader label="Working" />)
    expect(screen.getByRole('img', { name: 'Working' })).toBeTruthy()
  })
})

describe('ThinkingTrace', () => {
  it('is open while working and closes when it settles', () => {
    const { rerender } = render(
      <ThinkingTrace working label="Thinking" doneLabel="Read 12 passages" steps={['a', 'b']} />,
    )
    const header = screen.getByRole('button')
    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(header.textContent).toContain('Thinking')
    rerender(
      <ThinkingTrace
        working={false}
        label="Thinking"
        doneLabel="Read 12 passages"
        steps={['a', 'b']}
      />,
    )
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(header.textContent).toContain('Read 12 passages')
  })

  it('keeps the researcher’s choice', () => {
    const { rerender } = render(<ThinkingTrace working steps={['a']} />)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
    rerender(<ThinkingTrace working={false} steps={['a', 'b']} />)
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })

  it('shows step details', () => {
    render(<ThinkingTrace working steps={[{ text: 'Reranking', detail: '12 kept' }]} />)
    expect(screen.getByText('Reranking')).toBeTruthy()
    expect(screen.getByText('12 kept')).toBeTruthy()
  })
})

describe('splitCitations', () => {
  const cites = [
    { n: 1, id: PAS1, title: 'Paper A' },
    { n: 2, id: PAS2, title: 'Paper B' },
  ]

  it('turns bracketed and bare ids into chips', () => {
    const parts = splitCitations(`Sparse attention helps [${PAS1}, ${PAS2}]. Also ${PAS2}.`, cites)
    expect(parts.map((p) => p.kind)).toEqual(['text', 'cite', 'cite', 'text', 'cite', 'text'])
    expect(plainText(parts)).toBe('Sparse attention helps [1] [2]. Also [2].')
  })

  it('matches [n] to a citation number', () => {
    expect(plainText(splitCitations('As shown [1].', cites))).toBe('As shown [1].')
    expect(splitCitations('As shown [1].', cites)[1]).toMatchObject({ kind: 'cite' })
  })

  it('leaves years and unmatched numbers in brackets as text', () => {
    const text = 'Published (2019) in volume [7].'
    expect(splitCitations(text, cites)).toEqual([{ kind: 'text', text }])
  })

  it('never shows a raw id it does not know', () => {
    const parts = splitCitations(`Claimed (${PAS9}).`, cites)
    expect(parts.map((p) => p.kind)).toEqual(['text', 'unknown', 'text'])
    expect(plainText(parts)).not.toContain('pas_')
  })
})

describe('StreamingText', () => {
  it('streams the words in, then offers Copy', () => {
    vi.useFakeTimers()
    const onDone = vi.fn()
    const text = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')
    const { container } = render(<StreamingText text={text} animate onDone={onDone} />)
    const body = container.querySelector('[aria-busy]') as HTMLElement
    expect(body.getAttribute('aria-busy')).toBe('true')
    expect(body.textContent).toBe('')
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(body.textContent?.length).toBeGreaterThan(0)
    expect(body.textContent).not.toContain('w39')
    act(() => {
      vi.advanceTimersByTime(3_000)
    })
    expect(body.textContent).toContain('w39')
    expect(body.getAttribute('aria-busy')).toBe('false')
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('shows everything at once when clicked', () => {
    vi.useFakeTimers()
    const { container } = render(<StreamingText text="one two three four" animate />)
    const body = container.querySelector('[aria-busy]') as HTMLElement
    fireEvent.click(body)
    expect(body.textContent).toBe('one two three four')
  })

  it('shows history at once, with chips that open their source', () => {
    const onOpen = vi.fn()
    render(<StreamingText text={`Yes [${PAS1}].`} citations={[{ n: 1, id: PAS1, onOpen }]} />)
    fireEvent.click(screen.getByRole('button', { name: /Source 1/ }))
    expect(onOpen).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Copy answer' })).toBeTruthy()
  })

  it('copies plain text with numbered citations', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<StreamingText text={`Yes [${PAS1}].`} citations={[{ n: 1, id: PAS1 }]} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy answer' }))
    })
    expect(writeText).toHaveBeenCalledWith('Yes [1].')
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
  })
})

describe('AssistantMessage', () => {
  it('turns ids in a string answer into source chips', () => {
    render(
      <ul>
        <AssistantMessage sources={[{ n: 1, id: PAS1, title: 'Paper A' }]}>
          {`It does [${PAS1}].`}
        </AssistantMessage>
      </ul>,
    )
    expect(screen.queryByText(new RegExp(PAS1))).toBeNull()
    expect(screen.getByRole('button', { name: 'Source 1: Paper A' })).toBeTruthy()
  })
})

describe('AgentTask', () => {
  it('shows the pixel loader while running and a check when done', () => {
    const { rerender } = render(
      <ul>
        <AgentTask title="Search" state="running" startedAt={Date.now()} steps={['a']} />
      </ul>,
    )
    expect(screen.getByRole('img', { name: 'Working' })).toBeTruthy()
    rerender(
      <ul>
        <AgentTask title="Search" state="done" startedAt={0} finishedAt={1000} steps={['a']} />
      </ul>,
    )
    expect(screen.getByRole('img', { name: 'Done' })).toBeTruthy()
  })
})

describe('CodeBlock', () => {
  it('numbers lines and copies the code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<CodeBlock code={'{\n  "a": 1\n}'} language="json" filename="plan.json" />)
    const figure = screen.getByRole('figure', { name: 'plan.json' })
    expect(figure.textContent).toContain('"a": 1')
    expect(figure.textContent).toContain('3')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))
    })
    expect(writeText).toHaveBeenCalledWith('{\n  "a": 1\n}')
  })

  it('reads a unified diff', () => {
    const diff = [
      '--- method.py (run 1)',
      '+++ method.py (run 2)',
      '@@ -1,3 +1,3 @@',
      ' import numpy as np',
      '-lr = 0.1',
      '+lr = 0.01',
      ' train(lr)',
    ].join('\n')
    expect(parseDiff(diff)).toEqual([
      { kind: 'hunk', text: '@@ -1,3 +1,3 @@', n: null },
      { kind: 'ctx', text: 'import numpy as np', n: 1 },
      { kind: 'del', text: 'lr = 0.1', n: 2 },
      { kind: 'add', text: 'lr = 0.01', n: 2 },
      { kind: 'ctx', text: 'train(lr)', n: 3 },
    ])
    render(<CodeBlock code={diff} language="diff" filename="method.py" />)
    const figure = screen.getByRole('figure', { name: 'method.py' })
    expect(figure.textContent).toContain('+1')
    expect(figure.textContent).toContain('−1')
    expect(figure.textContent).toContain('removed: lr = 0.1')
  })
})
