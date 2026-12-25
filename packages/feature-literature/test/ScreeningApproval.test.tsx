// @vitest-environment jsdom
import type { Approval, LibreApi } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScreeningApproval } from '../src/approvals/ScreeningApproval'

beforeEach(() => {
  window.libre = {
    invoke: vi.fn(async () => ({})) as unknown as LibreApi['invoke'],
    on: () => () => {},
  }
})
afterEach(cleanup)

const decision = (n: number, d: 'include' | 'exclude') => ({
  paperId: `pap_${d}_${n}`,
  decision: d,
  reason: `${d} reason ${n}`,
})

const show = (includes: number, excludes: number, onRespond = vi.fn()) => {
  const payload = {
    decisions: [
      ...Array.from({ length: includes }, (_, i) => decision(i, 'include')),
      ...Array.from({ length: excludes }, (_, i) => decision(i, 'exclude')),
    ],
    evidence: [{ paperId: 'pap_include_0', column: 'method', value: 'GNN' }],
  }
  render(<ScreeningApproval approval={{ payload } as unknown as Approval} onRespond={onRespond} />)
  return onRespond
}

const approve = () => screen.getByRole('button', { name: /^Approve/ }) as HTMLButtonElement

describe('screening approval', () => {
  it('can be approved only after both lists were shown in full', () => {
    const onRespond = show(7, 2)
    expect(approve().disabled).toBe(true)
    expect(screen.getByText(/Look through both lists/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }))
    expect(screen.getByText('include reason 6')).toBeTruthy()
    expect(approve().disabled).toBe(true)

    fireEvent.click(screen.getByRole('tab', { name: /To exclude/ }))
    expect(approve().disabled).toBe(false)
    fireEvent.click(approve())
    expect(onRespond).toHaveBeenCalledWith({ decision: 'approved' })
  })

  it('does not ask to open an empty list', () => {
    show(2, 0)
    expect(approve().disabled).toBe(false)
  })

  it('says the evidence still has to be confirmed', () => {
    show(2, 0)
    expect(document.body.textContent).not.toMatch(/confirms the evidence/)
    expect(document.body.textContent).toMatch(/evidence cells stay suggestions/)
  })
})
