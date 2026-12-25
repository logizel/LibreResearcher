import type { Passage, Proof, Run } from '@libre/contracts'
import { Button, featureCall, Input, Textarea } from '@libre/ui'
import { type FormEvent, useState } from 'react'

export interface NewClaim {
  claimId: string
  text: string
  passageIds: string[]
  runIds: string[]
  proofIds: string[]
}

/**
 * Adds a locked claim: the researcher writes the sentence, then picks the passages, runs and
 * theorems that support it. Only a theorem that Lean's kernel accepted is offered. Passages come from a search of the project's library, so a claim can only cite
 * passages that exist. The checks run on it when the section is saved.
 */
export function ClaimInserter({
  runs,
  proofs = [],
  disabled,
  onInsert,
}: {
  runs: Run[]
  proofs?: Proof[]
  disabled: boolean
  onInsert(claim: NewClaim): void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ passage: Passage; title: string }[]>([])
  const [passageIds, setPassageIds] = useState<string[]>([])
  const [runIds, setRunIds] = useState<string[]>([])
  const [proofIds, setProofIds] = useState<string[]>([])
  const proved = proofs.filter((p) => p.status === 'verified')
  const [error, setError] = useState<string | null>(null)

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id]

  const search = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      setResults(
        await featureCall<{ passage: Passage; title: string }[]>('writing', 'passages.search', {
          text: query,
        }),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const insert = () => {
    onInsert({
      claimId: `clm_${crypto.randomUUID()}`,
      text: text.trim(),
      passageIds,
      runIds,
      proofIds,
    })
    setText('')
    setPassageIds([])
    setRunIds([])
    setProofIds([])
    setResults([])
    setQuery('')
    setOpen(false)
  }

  if (!open) {
    return (
      <Button disabled={disabled} onClick={() => setOpen(true)}>
        Insert claim
      </Button>
    )
  }

  return (
    <fieldset className="wr-claim-inserter" aria-label="New claim">
      <Textarea
        aria-label="Claim text"
        placeholder='The claim, such as: Attention improves BLEU by "2.0 points".'
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <form className="wr-workspace__actions" onSubmit={(e) => void search(e)}>
        <Input
          aria-label="Search passages"
          placeholder="Search the library for supporting passages"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" disabled={!query.trim()}>
          Search
        </Button>
      </form>
      {error && (
        <p className="wr-error" role="alert">
          {error}
        </p>
      )}
      {results.length > 0 && (
        <ul className="wr-picker-list" aria-label="Passages">
          {results.map(({ passage, title }) => (
            <li key={passage.id}>
              <label>
                <input
                  type="checkbox"
                  checked={passageIds.includes(passage.id)}
                  onChange={() => setPassageIds((ids) => toggle(ids, passage.id))}
                />{' '}
                <strong>
                  {title}, p.{passage.page}:
                </strong>{' '}
                {passage.text.slice(0, 240)}
              </label>
            </li>
          ))}
        </ul>
      )}
      {runs.length > 0 && (
        <ul className="wr-picker-list" aria-label="Runs">
          {runs.map((run) => (
            <li key={run.id}>
              <label>
                <input
                  type="checkbox"
                  checked={runIds.includes(run.id)}
                  onChange={() => setRunIds((ids) => toggle(ids, run.id))}
                />{' '}
                Run {run.id.slice(4, 12)} ({run.kept ? 'kept' : 'discarded'}):{' '}
                {Object.entries(run.metrics)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(', ')}
              </label>
            </li>
          ))}
        </ul>
      )}
      {proved.length > 0 && (
        <ul className="wr-picker-list" aria-label="Theorems">
          {proved.map((proof) => (
            <li key={proof.id}>
              <label>
                <input
                  type="checkbox"
                  checked={proofIds.includes(proof.id)}
                  onChange={() => setProofIds((ids) => toggle(ids, proof.id))}
                />{' '}
                <strong>{proof.theorem}</strong> (proved in Lean):{' '}
                <code>{proof.statement.slice(0, 240)}</code>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="wr-workspace__actions">
        <Button
          variant="primary"
          disabled={!text.trim() || passageIds.length + runIds.length + proofIds.length === 0}
          onClick={insert}
        >
          Insert
        </Button>
        <Button onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </fieldset>
  )
}
