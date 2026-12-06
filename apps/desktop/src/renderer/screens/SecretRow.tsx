import type { SecretId, SettingHelp } from '@libre/contracts'
import { Button, invoke } from '@libre/ui'
import { useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'
import { HelpNote } from './HelpNote'
import { WeakStorageQuestion } from './WeakStorageQuestion'

/** One source key, such as the CORE key. The key itself never comes back from the app. */
export function SecretRow({
  id,
  label,
  help,
  stored,
  onChanged,
}: {
  id: SecretId
  label: string
  help: SettingHelp
  stored: boolean
  onChanged: () => Promise<void>
}) {
  const { error, run } = useAction()
  const [key, setKey] = useState('')
  const [confirming, setConfirming] = useState(false)

  const save = (allowWeak: boolean) =>
    run(async () => {
      const result = await invoke('secrets:set', { id, key, ...(allowWeak ? { allowWeak } : {}) })
      setConfirming(!result.stored && result.warning === 'weak_backend')
      if (result.stored) {
        setKey('')
        await onChanged()
      }
    })

  const remove = () =>
    run(async () => {
      await invoke('secrets:delete', id)
      await onChanged()
    })

  return (
    <fieldset className="app-card" aria-label={label}>
      <ErrorNote message={error} />
      <div className="app-row">
        <label>
          {label}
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
        <span className="app-muted">{stored ? 'Key stored' : 'No key'}</span>
        <Button onClick={() => save(false)} disabled={key.trim() === ''}>
          Save key
        </Button>
        {stored && (
          <Button variant="danger" onClick={remove}>
            Remove key
          </Button>
        )}
      </div>
      <HelpNote help={help} />
      {confirming && (
        <WeakStorageQuestion onStore={() => save(true)} onCancel={() => setConfirming(false)} />
      )}
    </fieldset>
  )
}
