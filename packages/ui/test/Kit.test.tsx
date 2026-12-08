import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CommandPalette,
  ContextCards,
  FilterChips,
  filterPalette,
  LiveText,
  liveText,
  type PaletteItem,
  RecommendationCard,
  ResearchFlow,
  SelectionActions,
  signalOf,
} from '../src/index'

afterEach(cleanup)

describe('RecommendationCard', () => {
  const options = [
    {
      key: 'g1',
      body: 'Gap one in full',
      short: 'Gap one',
      signal: 3 as const,
      label: 'Score 4.5',
    },
    {
      key: 'g2',
      body: 'Gap two in full',
      short: 'Gap two',
      signal: 1 as const,
      label: 'Score 1.2',
    },
  ]

  it('accepts the shown option', () => {
    const onAccept = vi.fn()
    render(<RecommendationCard title="Pick" options={options} onAccept={onAccept} />)
    expect(screen.getByText('Gap one in full')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ key: 'g1' }))
    expect((screen.getByRole('button', { name: /Accepted/ }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('promotes an alternative, then accepts it', () => {
    const onAccept = vi.fn()
    render(<RecommendationCard title="Pick" options={options} onAccept={onAccept} />)
    fireEvent.click(screen.getByRole('button', { name: 'Alternatives (1)' }))
    fireEvent.click(screen.getByRole('button', { name: /Gap two/ }))
    expect(screen.getByText('Gap two in full')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ key: 'g2' }))
  })
})

describe('signalOf', () => {
  it('maps a 0–1 score to bars', () => {
    expect(signalOf(null)).toBe(0)
    expect(signalOf(0)).toBe(0)
    expect(signalOf(0.2)).toBe(1)
    expect(signalOf(0.5)).toBe(2)
    expect(signalOf(0.9)).toBe(3)
  })
})

describe('FilterChips', () => {
  it('marks the chosen chip and reports a new choice', () => {
    const onChange = vi.fn()
    render(
      <FilterChips
        value="all"
        onChange={onChange}
        options={[
          { key: 'all', label: 'All', count: 3 },
          { key: 'included', label: 'Included', count: 1, tone: 'success' },
        ]}
      />,
    )
    expect(screen.getByRole('button', { name: /^All/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /^Included/ }))
    expect(onChange).toHaveBeenCalledWith('included')
  })
})

describe('ContextCards', () => {
  it('lists the passages and opens one', () => {
    const onOpen = vi.fn()
    render(
      <ContextCards
        chunks={[
          { id: 'a', n: 1, title: 'Paper A', meta: 'Page 2', body: 'Text A', onOpen },
          { id: 'b', n: 2, title: 'Paper B', body: 'Text B' },
        ]}
      />,
    )
    expect(screen.getByText('Paper A')).toBeTruthy()
    expect(screen.getByText('Page 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Open/ }))
    expect(onOpen).toHaveBeenCalled()
  })

  it('shows nothing without chunks', () => {
    const { container } = render(<ContextCards chunks={[]} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('ResearchFlow', () => {
  it('marks the current step and opens a step on click', () => {
    const onClick = vi.fn()
    render(
      <ResearchFlow
        steps={[
          { id: 'plan', label: 'Plan', state: 'done' },
          { id: 'search', label: 'Search', state: 'now', onClick },
          { id: 'exp', label: 'Experiment', state: 'skipped', optional: true },
        ]}
      />,
    )
    const now = screen.getByRole('button', { name: 'Search: to do now' })
    expect(now.getAttribute('aria-current')).toBe('step')
    fireEvent.click(now)
    expect(onClick).toHaveBeenCalled()
    expect(screen.getByLabelText('Plan: done')).toBeTruthy()
    expect(screen.getByLabelText('Experiment: skipped')).toBeTruthy()
  })
})

describe('CommandPalette', () => {
  const items = (onSelect = vi.fn()): PaletteItem[] => [
    { id: 'a', label: 'Papers', group: 'Screens', keywords: 'literature', onSelect },
    { id: 'b', label: 'Plan the search', group: 'Agents', hint: '/plan', onSelect },
    { id: 'c', label: 'Settings', group: 'Screens', keywords: 'keys providers', onSelect },
  ]

  it('filters by label, hint and keywords, best first', () => {
    expect(filterPalette(items(), '').map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(filterPalette(items(), 'keys').map((i) => i.id)).toEqual(['c'])
    expect(filterPalette(items(), '/plan').map((i) => i.id)).toEqual(['b'])
    expect(filterPalette(items(), 'pa').map((i) => i.id)[0]).toBe('a')
    expect(filterPalette(items(), 'nothing here')).toEqual([])
  })

  it('moves with the arrow keys and runs the item on Enter', () => {
    const onSelect = vi.fn()
    const onOpenChange = vi.fn()
    render(<CommandPalette open onOpenChange={onOpenChange} items={items(onSelect)} />)
    const input = screen.getByRole('combobox', { name: 'Search' })
    fireEvent.change(input, { target: { value: 's' } })
    const list = screen.getByRole('listbox')
    expect(within(list).getAllByRole('option').length).toBeGreaterThan(1)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('says so when nothing matches', () => {
    render(<CommandPalette open onOpenChange={() => {}} items={items()} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Search' }), {
      target: { value: 'zzz' },
    })
    expect(screen.getByText('No results found')).toBeTruthy()
  })
})

describe('SelectionActions', () => {
  it('shows the actions for a selection inside it and passes the text', () => {
    const onSelect = vi.fn()
    render(
      <SelectionActions actions={[{ id: 'find', label: 'Find support', onSelect }]}>
        <p>Graph models beat transformers on small data.</p>
      </SelectionActions>,
    )
    const text = screen.getByText(/Graph models/).firstChild as Text
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 12)
    // jsdom has no layout, and may hand back a copy of the range.
    Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 50, 10)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    vi.useFakeTimers()
    fireEvent.mouseUp(document)
    act(() => {
      vi.runAllTimers()
    })
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Find support' }))
    expect(onSelect).toHaveBeenCalledWith('Graph models')
  })
})

describe('LiveText', () => {
  const id = 'pas_0193a1b2-0000-4000-8000-000000000001'

  it('leaves out citations of ids, and one cut off at the end', () => {
    expect(liveText(`Attention is sparse [${id}]. It`)).toBe('Attention is sparse. It')
    expect(liveText(`Attention is sparse [${id.slice(0, 10)}`)).toBe('Attention is sparse')
    expect(liveText('Attention is sparse (pas_')).toBe('Attention is sparse')
    // Ordinary brackets stay.
    expect(liveText('Shown in 2019 (Smith et al.) and [3].')).toBe(
      'Shown in 2019 (Smith et al.) and [3].',
    )
  })

  it('shows the text written so far, marked busy', () => {
    render(<LiveText text={`Attention is sparse [${id}]`} />)
    const box = screen.getByText('Attention is sparse')
    expect(box.getAttribute('aria-busy')).toBe('true')
  })
})
