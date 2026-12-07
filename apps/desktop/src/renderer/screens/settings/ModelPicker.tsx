import type { ProviderConfig } from '@libre/contracts'
import { Input, Select } from '@libre/ui'
import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { Slot } from '../../modelChoice'

export type ModelList =
  | { status: 'loading' }
  | { status: 'ok'; models: string[] }
  | { status: 'error'; error: string }

/** Each provider's models, asked of the provider once per visit. */
export function useModelLists() {
  const [lists, setLists] = useState<Record<string, ModelList>>({})
  const asked = useRef(new Set<string>())
  const load = useCallback(async (providerId: string, again = false) => {
    if (asked.current.has(providerId) && !again) return
    asked.current.add(providerId)
    setLists((l) => ({ ...l, [providerId]: { status: 'loading' } }))
    let next: ModelList
    try {
      const result = await window.libre.invoke('keys:models', providerId)
      next = result.ok
        ? { status: 'ok', models: result.models }
        : { status: 'error', error: result.error }
    } catch (e) {
      next = { status: 'error', error: e instanceof Error ? e.message : String(e) }
    }
    setLists((l) => ({ ...l, [providerId]: next }))
  }, [])
  /** Forget a provider's list, after its key changed. */
  const forget = useCallback((providerId: string) => {
    asked.current.delete(providerId)
    setLists(({ [providerId]: _gone, ...rest }) => rest)
  }, [])
  return { lists, load, forget }
}

/** A provider, then one of its models. The model can be typed when the list is not available. */
export function ModelPicker({
  label,
  value,
  onChange,
  providers,
  lists,
  load,
  allowNone = true,
}: {
  label: string
  value: Slot
  onChange: (next: Slot) => void
  providers: ProviderConfig[]
  lists: Record<string, ModelList>
  load: (providerId: string, again?: boolean) => void
  allowNone?: boolean
}) {
  const listId = useId()
  const providerId = value?.providerId ?? ''
  const list = providerId ? lists[providerId] : undefined

  useEffect(() => {
    if (providerId) load(providerId)
  }, [providerId, load])

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={`${label} provider`}
          className="w-44"
          value={providerId}
          onChange={(e) =>
            onChange(e.target.value === '' ? null : { providerId: e.target.value, modelId: '' })
          }
        >
          {(allowNone || providerId === '') && <option value="">Choose a provider</option>}
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id}
            </option>
          ))}
        </Select>
        <Input
          aria-label={`${label} model`}
          className="min-w-48 flex-1"
          list={listId}
          placeholder={providerId ? 'Pick or type a model' : 'Choose a provider first'}
          disabled={providerId === ''}
          value={value?.modelId ?? ''}
          onChange={(e) => value && onChange({ ...value, modelId: e.target.value })}
        />
        {list?.status === 'ok' && (
          <datalist id={listId}>
            {list.models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        )}
        {providerId && (
          <button
            type="button"
            aria-label={`Reload the models of ${providerId}`}
            title="Ask the provider for its models again"
            onClick={() => load(providerId, true)}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw
              className={list?.status === 'loading' ? 'size-3.5 animate-spin' : 'size-3.5'}
            />
          </button>
        )}
      </div>
      {list?.status === 'ok' && (
        <span className="text-xs text-muted-foreground">
          {list.models.length === 0
            ? `${providerId} listed no chat models. Type the model name.`
            : `${list.models.length} models from ${providerId}. Click the field to pick one.`}
        </span>
      )}
      {list?.status === 'error' && (
        <span className="text-xs text-muted-foreground">
          Could not list the models ({list.error}). Type the model name as {providerId} writes it.
        </span>
      )}
    </div>
  )
}
