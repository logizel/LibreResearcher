import { type Approval, ApprovalIdSchema, JobIdSchema } from '@libre/contracts'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalCard } from '../src/index'

afterEach(cleanup)

const approval: Approval = {
  id: ApprovalIdSchema.parse('apr_00000000-0000-4000-8000-000000000001'),
  jobId: JobIdSchema.parse('job_00000000-0000-4000-8000-000000000001'),
  key: 'confirm',
  kind: 'generic',
  payload: { label: 'a' },
  status: 'pending',
  response: null,
  createdAt: 1,
  respondedAt: null,
}

function setup(overrides: Partial<Approval> = {}) {
  const onRespond = vi.fn()
  render(<ApprovalCard approval={{ ...approval, ...overrides }} onRespond={onRespond} />)
  return onRespond
}

describe('ApprovalCard', () => {
  it('shows the kind and the proposed payload', () => {
    setup()
    expect(screen.getByText('generic')).toBeTruthy()
    // In words first: the field and its value.
    expect(screen.getByText('Label')).toBeTruthy()
    expect(screen.getByText('a')).toBeTruthy()
    expect(screen.queryByRole('figure')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show as JSON' }))
    expect(screen.getByRole('figure').textContent).toMatch(/"label": "a"/)
  })

  it('Approve sends an approved decision', () => {
    const onRespond = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({ decision: 'approved' })
  })

  it('Reject sends a rejected decision', () => {
    const onRespond = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({ decision: 'rejected' })
  })

  it('Edit opens the payload as JSON and sends the edited value', () => {
    const onRespond = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const box = screen.getByRole('textbox', { name: 'Edit payload' }) as HTMLTextAreaElement
    expect(JSON.parse(box.value)).toEqual({ label: 'a' })
    expect(onRespond).not.toHaveBeenCalled()

    fireEvent.change(box, { target: { value: '{"label":"b"}' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send edit' }))

    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      decision: 'edited',
      value: { label: 'b' },
    })
  })

  it('invalid JSON shows an error and sends nothing', () => {
    const onRespond = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit payload' }), {
      target: { value: '{"label":' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send edit' }))

    expect(screen.getByRole('alert').textContent).toMatch(/invalid json/i)
    expect(onRespond).not.toHaveBeenCalled()
  })

  it('Cancel closes the editor without sending', () => {
    const onRespond = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy()
    expect(onRespond).not.toHaveBeenCalled()
  })

  it('an answered approval shows its status and offers no answer buttons', () => {
    setup({ status: 'rejected', response: { reason: 'no' }, respondedAt: 2 })
    expect(screen.getByText('rejected')).toBeTruthy()
    // Only the toggle that shows the payload as JSON is left.
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Show as JSON'])
  })
})
