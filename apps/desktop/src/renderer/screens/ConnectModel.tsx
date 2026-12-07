import { Badge, Button, Input, Label } from '@libre/ui'
import { Check } from 'lucide-react'
import { useId, useState } from 'react'
import {
  NO_KEY,
  OTHER_SERVER,
  PROVIDER_PRESETS,
  type ProviderPreset,
  sortModels,
  suggestModel,
} from '../../shared/providerPresets'
import { ErrorNote } from '../ErrorNote'
import { withFirstModel, withProvider } from '../setup'
import { useAction } from '../useAction'
import { WeakStorageQuestion } from './WeakStorageQuestion'

type Models = { status: 'ok'; models: string[] } | { status: 'error'; error: string } | null

const FREE = PROVIDER_PRESETS.filter((p) => p.free)
const PAID = [...PROVIDER_PRESETS.filter((p) => !p.free), OTHER_SERVER]

/**
 * The first model: pick a provider (free ones first), paste its key, then pick one of the models
 * it offers. The key is tested with one small call before the step counts as done.
 */
export function ConnectModelForm({ onDone }: { onDone: () => Promise<void> }) {
  const { error, run } = useAction()
  const listId = useId()
  const [preset, setPreset] = useState<ProviderPreset | null>(null)
  const [baseURL, setBaseURL] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  /** The provider whose key is stored, once connected. */
  const [connected, setConnected] = useState<string | null>(null)
  const [models, setModels] = useState<Models>(null)
  const [modelId, setModelId] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  /** Providers connected earlier in this visit, so a new choice replaces them for every agent. */
  const [tried, setTried] = useState<string[]>([])

  const working = (action: () => Promise<void>) =>
    run(async () => {
      setBusy(true)
      try {
        await action()
      } finally {
        setBusy(false)
      }
    })

  const choose = (p: ProviderPreset) => {
    setPreset(p)
    setConnected(null)
    setModels(null)
    setModelId('')
    setFailed(null)
    setConfirming(false)
  }

  const loadModels = async (providerId: string) => {
    const result = await window.libre.invoke('keys:models', providerId)
    if (result.ok) {
      const sorted = sortModels(result.models)
      setModels({ status: 'ok', models: sorted })
      setModelId((m) => m || suggestModel(sorted))
    } else setModels({ status: 'error', error: result.error })
  }

  const connect = (allowWeak: boolean) =>
    working(async () => {
      if (!preset) return
      setConfirming(false)
      setFailed(null)
      const secret = preset.noKey ? NO_KEY : key.trim()
      if (secret === '') throw new Error(`Paste your ${preset.label} key.`)
      const current = await window.libre.invoke('settings:get')
      const added = withProvider(current, {
        id: preset.id,
        kind: preset.kind,
        baseURL: preset.baseURL ?? baseURL,
        family: preset.family,
      })
      // The provider must be in settings before its key can be stored.
      if (added.settings !== current) await window.libre.invoke('settings:set', added.settings)
      const result = await window.libre.invoke('keys:set', {
        providerId: added.providerId,
        key: secret,
        ...(allowWeak ? { allowWeak } : {}),
      })
      if (!result.stored) {
        // Nothing was saved: the computer has no secure key storage, so ask first.
        if (result.warning === 'weak_backend') setConfirming(true)
        else throw new Error('The key was not stored.')
        return
      }
      setKey('')
      setConnected(added.providerId)
      await loadModels(added.providerId)
    })

  const test = async (providerId: string, model: string) => {
    setFailed(null)
    const result = await window.libre.invoke('keys:test', { providerId, modelId: model })
    if (result.ok) await onDone()
    else setFailed(result.error ?? 'unknown reason')
  }

  const pickModel = () =>
    working(async () => {
      if (!preset || !connected) return
      const model = modelId.trim()
      if (model === '') throw new Error('Pick or type a model.')
      const [settings, keys] = await Promise.all([
        window.libre.invoke('settings:get'),
        window.libre.invoke('keys:status'),
      ])
      const chosen = withFirstModel(
        settings,
        keys,
        { kind: preset.kind, baseURL: preset.baseURL ?? baseURL, modelId: model },
        tried,
      )
      await window.libre.invoke('settings:set', chosen.settings)
      setTried((list) => (list.includes(chosen.providerId) ? list : [...list, chosen.providerId]))
      await test(chosen.providerId, model)
    })

  const tile = (p: ProviderPreset) => {
    const selected = preset?.id === p.id
    return (
      <label
        key={p.id}
        className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors ${
          selected ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-accent'
        }`}
      >
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <input
            type="radio"
            name="provider"
            className="sr-only"
            checked={selected}
            onChange={() => choose(p)}
            disabled={busy}
          />
          {p.label}
          {p.free && <Badge variant="success">Free</Badge>}
          {selected && <Check aria-hidden className="ml-auto size-4 text-primary" />}
        </span>
        <span className="text-xs text-muted-foreground">{p.blurb}</span>
      </label>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-xs text-muted-foreground">
        Prompts, including unpublished ideas, go to the provider you choose.
      </p>
      <ErrorNote message={error} />

      <fieldset aria-label="Provider" className="m-0 flex flex-col gap-2 border-0 p-0">
        <span className="text-xs font-semibold text-muted-foreground">Free to start</span>
        <div className="grid gap-2 sm:grid-cols-2">{FREE.map(tile)}</div>
        <span className="mt-1 text-xs font-semibold text-muted-foreground">
          Paid, or your own server
        </span>
        <div className="grid gap-2 sm:grid-cols-2">{PAID.map(tile)}</div>
      </fieldset>

      {preset && !connected && (
        <div className="flex flex-col gap-3">
          {preset.id === OTHER_SERVER.id && (
            <Label className="text-xs">
              Server address
              <Input
                value={baseURL}
                placeholder="Such as http://localhost:8000/v1"
                onChange={(e) => setBaseURL(e.target.value)}
                disabled={busy}
              />
            </Label>
          )}
          {preset.noKey ? (
            <p className="m-0 text-sm text-muted-foreground">
              {preset.label} needs no key. Start it on this computer, download a model in it, then
              connect.
            </p>
          ) : (
            <Label className="text-xs">
              API key
              <Input
                type="password"
                autoComplete="off"
                value={key}
                placeholder={`Paste your ${preset.label} key`}
                onChange={(e) => {
                  setKey(e.target.value)
                  setConfirming(false)
                }}
                disabled={busy}
              />
            </Label>
          )}
          {!preset.noKey && preset.keyPage && (
            <span className="-mt-1 text-xs text-muted-foreground">
              No key yet? Get one at{' '}
              <a href={preset.keyPage} target="_blank" rel="noreferrer" className="underline">
                {new URL(preset.keyPage).hostname}
              </a>
              . It is kept in your system's key store, never in a project file.
            </span>
          )}
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              onClick={() => connect(false)}
              disabled={busy || (!preset.noKey && key.trim() === '')}
            >
              Connect {preset.label}
            </Button>
            {busy && (
              <span role="status" className="text-sm text-muted-foreground">
                Working…
              </span>
            )}
          </div>
          {confirming && (
            <WeakStorageQuestion
              onStore={() => connect(true)}
              onCancel={() => setConfirming(false)}
            />
          )}
        </div>
      )}

      {preset && connected && (
        <div className="flex flex-col gap-3">
          <p role="status" className="m-0 text-sm text-success">
            {preset.label} is connected.
          </p>
          <Label className="text-xs">
            Model
            <Input
              list={listId}
              value={modelId}
              placeholder="Pick or type a model"
              onChange={(e) => setModelId(e.target.value)}
              disabled={busy}
            />
          </Label>
          {models?.status === 'ok' && (
            <datalist id={listId}>
              {models.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          )}
          <span className="-mt-1 text-xs text-muted-foreground">
            {models?.status === 'ok' &&
              (models.models.length === 0
                ? `${preset.label} listed no models. Type a model name.`
                : preset.id === 'openrouter'
                  ? `${models.models.length} models. Names ending in :free cost nothing; click the field to pick one.`
                  : `${models.models.length} models. Click the field to pick one.`)}
            {models?.status === 'error' &&
              (preset.noKey
                ? `Could not reach ${preset.label} (${models.error}). Is it running? Start it, then press Connect again.`
                : `Could not list the models (${models.error}). Type the model name as ${preset.label} writes it.`)}
          </span>
          <p className="m-0 text-xs text-muted-foreground">
            Every agent uses this model for now. The claim checker needs two models of different
            families, which you can choose later in Settings.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={pickModel} disabled={busy || modelId.trim() === ''}>
              Use this model
            </Button>
            <Button variant="ghost-muted" onClick={() => setConnected(null)} disabled={busy}>
              {preset.noKey ? 'Connect again' : 'Use another key'}
            </Button>
            {busy && (
              <span role="status" className="text-sm text-muted-foreground">
                Testing…
              </span>
            )}
          </div>
          {failed && (
            <div className="flex flex-col gap-2">
              <ErrorNote
                message={`The test call failed (${failed}). Check the model name, or try another model.`}
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={pickModel} disabled={busy}>
                  Test again
                </Button>
                <Button size="sm" onClick={() => working(onDone)} disabled={busy}>
                  Continue anyway
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
