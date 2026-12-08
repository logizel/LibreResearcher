import type { SecretId, SettingHelp } from '@libre/contracts'
import { Badge, Button, Input, invoke, Label } from '@libre/ui'
import { KeyRound, Trash2 } from 'lucide-react'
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
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3.5 shadow-xs"
      aria-label={label}
    >
      <legend className="sr-only">{label}</legend>
      <header className="flex flex-wrap items-center gap-2">
        <KeyRound aria-hidden className="size-4 text-muted-foreground" />
        <span className="text-sm font-semibold">{label}</span>
        <Badge variant={stored ? 'success' : 'muted'} className="ml-auto">
          {stored ? 'Key stored' : 'No key'}
        </Badge>
      </header>
      <ErrorNote message={error} />
      <div className="flex flex-wrap items-end gap-2">
        <Label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium">
          Key
          <Input
            aria-label={label}
            type="password"
            autoComplete="off"
            value={key}
            placeholder={stored ? 'Stored. Paste a new key to replace it.' : 'Paste the key'}
            onChange={(e) => {
              setKey(e.target.value)
              setConfirming(false)
            }}
          />
        </Label>
        <Button variant="primary" onClick={() => save(false)} disabled={key.trim() === ''}>
          Save key
        </Button>
        {stored && (
          <Button variant="ghost-muted" onClick={remove}>
            <Trash2 aria-hidden />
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
