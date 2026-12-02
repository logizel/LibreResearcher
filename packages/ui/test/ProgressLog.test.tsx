import { JobIdSchema } from '@libre/contracts'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProgressLog } from '../src/index'

afterEach(cleanup)

const jobId = JobIdSchema.parse('job_00000000-0000-4000-8000-000000000001')

describe('ProgressLog', () => {
  it('lists messages in order', () => {
    render(
      <ProgressLog
        events={[
          { jobId, message: 'starting' },
          { jobId, message: 'halfway', data: { n: 1 } },
        ]}
      />,
    )
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'starting',
      'halfway',
    ])
  })

  it('says so when there is no progress yet', () => {
    render(<ProgressLog events={[]} />)
    expect(screen.getByText('No progress yet.')).toBeTruthy()
    expect(screen.queryByRole('listitem')).toBeNull()
  })
})
