import type { KeyTestResult } from '@libre/contracts'
import { Button } from '@libre/ui'
import { useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'

export function KeyRow({
  providerId,
  stored,
  suggestedModel,
  onStored,
}: {
  providerId: string
  stored: boolean
  /** A model the researcher already picked from this provider, for the test. */
  suggestedModel: string
  onStored: () => Promise<void>
}) {
  const { error, run } = useAction()
  const [key, setKey] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [model, setModel] = useState(suggestedModel)
  const [test, setTest] = useState<KeyTestResult | 'running' | null>(null)

  const save = (allowWeak: boolean) =>
    run(async () => {
      setTest(null)
      const result = await window.libre.invoke('keys:set', {
        providerId,
        key,
        ...(allowWeak ? { allowWeak } : {}),
      })
      // Not stored and weak: nothing was saved yet, so ask first.
      setConfirming(!result.stored && result.warning === 'weak_backend')
      if (result.stored) {
        setKey('')
        await onStored()
      }
    })

  const runTest = () =>
    run(async () => {
      setTest('running')
      try {
        setTest(await window.libre.invoke('keys:test', { providerId, modelId: model.trim() }))
      } catch (e) {
        setTest(null)
        throw e
      }
    })

  return (
    <fieldset className="app-card" aria-label={`Key for ${providerId}`}>
      <div className="app-row">
        <strong>{providerId}</strong>
        <span className="app-muted">{stored ? 'Key stored' : 'No key'}</span>
      </div>
      <ErrorNote message={error} />
      <div className="app-row">
        <label>
          API key
          <input
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => {
              setKey(e.target.value)
              setConfirming(false)
            }}
          />
        </label>
        <Button onClick={() => save(false)} disabled={key.trim() === ''}>
          Save key
        </Button>
      </div>
      {confirming && (
        <div className="app-warning" role="alert">
          <p>
            This computer has no secure key storage. The key would be saved without real encryption,
            so anyone who can read your files could read it. Nothing has been saved yet.
          </p>
          <div className="app-row">
            <Button variant="danger" onClick={() => save(true)}>
              Store it anyway
            </Button>
            <Button onClick={() => setConfirming(false)}>Do not store it</Button>
          </div>
        </div>
      )}
      <div className="app-row">
        <label>
          Model to test with
          <input value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
        <Button onClick={runTest} disabled={!stored || model.trim() === '' || test === 'running'}>
          Test
        </Button>
        {test === 'running' && <span role="status">Testing…</span>}
        {test !== null && test !== 'running' && test.ok && (
          <span role="status">The key works.</span>
        )}
      </div>
      {test !== null && test !== 'running' && !test.ok && (
        <ErrorNote message={`The test failed: ${test.error ?? 'unknown reason'}`} />
      )}
    </fieldset>
  )
}
