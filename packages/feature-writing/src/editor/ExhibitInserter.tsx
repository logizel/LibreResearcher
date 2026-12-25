import type { Run } from '@libre/contracts'
import { Button, featureCall, Input, Textarea } from '@libre/ui'
import { useState } from 'react'
import { runLabel } from '../cite'

/** A new table or figure, as a block of the editor's document. */
export type NewExhibit =
  | { type: 'tableBlock'; attrs: { caption: string; rows: string[][]; runIds: string[] } }
  | { type: 'figureBlock'; attrs: { caption: string; file: string } }

/** Rows from a pasted spreadsheet (tabs) or plain text (commas). The first row is the header. */
export function parseTable(text: string): string[][] {
  const separator = text.includes('\t') ? '\t' : ','
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.split(separator).map((cell) => cell.trim()))
}

/** One row per run, one column per metric, with the numbers exactly as the runs recorded them. */
export function runsTable(chosen: Run[], all: Run[]): string[][] {
  const metrics = [...new Set(chosen.flatMap((run) => Object.keys(run.metrics)))]
  return [
    ['Run', ...metrics],
    ...chosen.map((run) => [
      runLabel(run, all),
      ...metrics.map((metric) => String(run.metrics[metric] ?? '')),
    ]),
  ]
}

/**
 * Adds a table or a figure. A table can be filled from experiment runs, so its numbers come from the
 * records. A pasted table can name the runs its numbers come from, and the final checks trace them.
 */
export function ExhibitInserter({
  runs,
  disabled,
  onInsert,
}: {
  runs: Run[]
  disabled: boolean
  onInsert(exhibit: NewExhibit): void
}) {
  const [open, setOpen] = useState<'table' | 'figure' | null>(null)
  const [caption, setCaption] = useState('')
  const [pasted, setPasted] = useState('')
  const [runIds, setRunIds] = useState<string[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    setOpen(null)
    setCaption('')
    setPasted('')
    setRunIds([])
    setFile(null)
    setError(null)
  }

  const insert = async () => {
    setError(null)
    try {
      if (open === 'table') {
        const chosen = runs.filter((run) => runIds.includes(run.id))
        const rows = pasted.trim() ? parseTable(pasted) : runsTable(chosen, runs)
        onInsert({ type: 'tableBlock', attrs: { caption: caption.trim(), rows, runIds } })
      } else if (file) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const stored = await featureCall<{ file: string }>('writing', 'figures.add', { bytes })
        onInsert({
          type: 'figureBlock',
          attrs: { caption: caption.trim(), file: stored.file },
        })
      }
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  if (!open) {
    return (
      <>
        <Button disabled={disabled} onClick={() => setOpen('table')}>
          Insert table
        </Button>
        <Button disabled={disabled} onClick={() => setOpen('figure')}>
          Insert figure
        </Button>
      </>
    )
  }

  const ready =
    caption.trim() !== '' &&
    (open === 'figure' ? file !== null : pasted.trim() !== '' || runIds.length > 0)

  return (
    <fieldset
      className="wr-claim-inserter"
      aria-label={open === 'table' ? 'New table' : 'New figure'}
    >
      <Input
        aria-label="Caption"
        placeholder={
          open === 'table' ? 'Caption, such as: Scores of every run' : 'What the figure shows'
        }
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
      />
      {open === 'table' ? (
        <>
          {runs.length > 0 && (
            <ul className="wr-picker-list" aria-label="Runs">
              {runs.map((run) => (
                <li key={run.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={runIds.includes(run.id)}
                      onChange={() =>
                        setRunIds((ids) =>
                          ids.includes(run.id)
                            ? ids.filter((id) => id !== run.id)
                            : [...ids, run.id],
                        )
                      }
                    />{' '}
                    {runLabel(run, runs)}:{' '}
                    {Object.entries(run.metrics)
                      .map(([k, v]) => `${k} ${v}`)
                      .join(', ')}
                  </label>
                </li>
              ))}
            </ul>
          )}
          <Textarea
            aria-label="Table data"
            placeholder="Leave this empty to make the table from the runs you tick. Or paste cells from a spreadsheet, the header row first, and tick the runs the numbers come from."
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
        </>
      ) : (
        <input
          type="file"
          aria-label="Image file"
          accept="image/png,image/jpeg"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      )}
      {error && (
        <p className="wr-error" role="alert">
          {error}
        </p>
      )}
      <div className="wr-workspace__actions">
        <Button variant="primary" disabled={!ready} onClick={() => void insert()}>
          Insert
        </Button>
        <Button onClick={close}>Cancel</Button>
      </div>
    </fieldset>
  )
}
