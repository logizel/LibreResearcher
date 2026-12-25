// @vitest-environment jsdom
import { fixtures } from '@libre/contracts/testing'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExhibitInserter, parseTable, runsTable } from '../src/editor/ExhibitInserter'

afterEach(cleanup)
const [run] = fixtures.runs

describe('tables and figures in the editor', () => {
  it('reads a table pasted from a spreadsheet or written with commas', () => {
    expect(parseTable('Run\tScore\nA\t0.5\n')).toEqual([
      ['Run', 'Score'],
      ['A', '0.5'],
    ])
    expect(parseTable('Run, Score\nA, 0.5')).toEqual([
      ['Run', 'Score'],
      ['A', '0.5'],
    ])
  })

  it('builds a results table from the runs themselves, so no number is typed', () => {
    const rows = runsTable(fixtures.runs.slice(0, 1), fixtures.runs)
    const metrics = Object.keys(run?.metrics ?? {})
    expect(rows[0]).toEqual(['Run', ...metrics])
    expect(rows[1]?.slice(1)).toEqual(metrics.map((m) => String(run?.metrics[m])))
  })

  it('inserts the chosen runs with their ids, which the final checks trace', () => {
    const onInsert = vi.fn()
    render(<ExhibitInserter runs={fixtures.runs} disabled={false} onInsert={onInsert} />)
    fireEvent.click(screen.getByRole('button', { name: 'Insert table' }))
    fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'Scores' } })
    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }))
    expect(onInsert).toHaveBeenCalledWith({
      type: 'tableBlock',
      attrs: {
        caption: 'Scores',
        rows: runsTable(fixtures.runs.slice(0, 1), fixtures.runs),
        runIds: [run?.id],
      },
    })
  })
})
