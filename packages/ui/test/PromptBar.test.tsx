// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PromptBar, type PromptMention, tokenAt } from '../src/PromptBar'

afterEach(cleanup)

describe('tokenAt', () => {
  it('finds a command only at the start, and a mention after a space', () => {
    expect(tokenAt('/dra', 4)).toEqual({ kind: '/', query: 'dra', start: 0 })
    expect(tokenAt('/draft now', 10)).toBeNull()
    expect(tokenAt('about @vas', 10)).toEqual({ kind: '@', query: 'vas', start: 6 })
    expect(tokenAt('me@uni', 6)).toBeNull()
    expect(tokenAt('plain', 5)).toBeNull()
  })
})

function Harness({ onSubmit }: { onSubmit: () => void }) {
  const [value, setValue] = useState('')
  const [attached, setAttached] = useState<PromptMention[]>([])
  return (
    <PromptBar
      value={value}
      onChange={setValue}
      onSubmit={onSubmit}
      commands={[
        { id: 'draft', label: 'Draft', description: 'Write the paper' },
        { id: 'review', label: 'Review', description: 'Mock review' },
      ]}
      mentions={[{ id: 'p1', label: 'Attention is all you need' }]}
      attached={attached}
      onAttach={(m) => setAttached([...attached, m])}
      onDetach={(id) => setAttached(attached.filter((a) => a.id !== id))}
    />
  )
}

describe('PromptBar', () => {
  it('opens commands on slash and picks one with Enter, without sending', () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: '/re', selectionStart: 3 } })
    expect(screen.getByRole('listbox', { name: 'Commands' })).toBeTruthy()
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('/review'),
    ])
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(box.value).toBe('/review ')
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('adds a paper with @ as a chip, and removes it', () => {
    render(<Harness onSubmit={vi.fn()} />)
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'compare @att', selectionStart: 12 } })
    fireEvent.keyDown(box, { key: 'Tab' })
    expect(box.value).toBe('compare ')
    expect(screen.getByRole('list', { name: 'Added papers' }).textContent).toContain('Attention')
    fireEvent.click(screen.getByRole('button', { name: 'Remove Attention is all you need' }))
    expect(screen.queryByRole('list', { name: 'Added papers' })).toBeNull()
  })

  it('does not send empty text, and Shift+Enter is a new line', () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    const box = screen.getByLabelText('Message')
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.change(box, { target: { value: 'hi' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
