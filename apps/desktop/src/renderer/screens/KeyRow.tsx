import type { KeyTestResult } from '@libre/contracts'
import { Button } from '@libre/ui'
import { useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'
import { WeakStorageQuestion } from './WeakStorageQuestion'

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
  /** Saved, but no model name to test it with. */
  const [untested, setUntested] = useState(false)

  /** One tiny call with the stored key ("each key is tested with a small call when it's added"). */
  const testWith = async (modelId: string) => {
    setUntested(false)
    setTest('running')
    try {
      setTest(await window.libre.invoke('keys:test', { providerId, modelId }))
    } catch (e) {
      setTest(null)
      throw e
    }
  }

  const save = (allowWeak: boolean) =>
    run(async () => {
      setTest(null)
      setUntested(false)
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
        // Test it at once, if we know a model to test it with.
        if (model.trim() === '') setUntested(true)
        else await testWith(model.trim())
      }
    })

  const runTest = () => run(() => testWith(model.trim()))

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
        <WeakStorageQuestion onStore={() => save(true)} onCancel={() => setConfirming(false)} />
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
        <ErrorNote
          message={`The key is saved, but the test failed: ${test.error ?? 'unknown reason'}`}
        />
      )}
      {untested && (
        <p className="app-muted" role="status">
          The key is saved. Enter a model name and press Test to check that it works.
        </p>
      )}
    </fieldset>
  )
}
