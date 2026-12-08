// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { Combobox, matchesQuery } from '../src/Combobox'

afterEach(cleanup)

function Picker({ options }: { options: string[] }) {
  const [value, setValue] = useState('')
  return (
    <>
      <Combobox aria-label="Model" value={value} onChange={setValue} options={options} />
      <output>{value}</output>
    </>
  )
}

const MODELS = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'qwen/qwen3-32b']

describe('Combobox', () => {
  it('matches every word of the query in any order', () => {
    expect(matchesQuery('llama-3.3-70b-versatile', '70 llama')).toBe(true)
    expect(matchesQuery('qwen/qwen3-32b', 'llama')).toBe(false)
  })

  it('filters as the researcher types and picks with the keyboard', () => {
    render(<Picker options={MODELS} />)
    const field = screen.getByRole('combobox', { name: 'Model' })
    fireEvent.focus(field)
    expect(screen.getAllByRole('option')).toHaveLength(3)
    fireEvent.change(field, { target: { value: 'oss' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['openai/gpt-oss-120b'])
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(screen.getByRole('status', { hidden: true }).textContent).toBe('openai/gpt-oss-120b')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('keeps a typed value that is not in the list', () => {
    render(<Picker options={MODELS} />)
    const field = screen.getByRole('combobox', { name: 'Model' })
    fireEvent.change(field, { target: { value: 'my-own-model' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect((field as HTMLInputElement).value).toBe('my-own-model')
  })
})
