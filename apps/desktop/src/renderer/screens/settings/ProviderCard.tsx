import type { KeyTestResult, ProviderConfig } from '@libre/contracts'
import { Badge, Button, Combobox, Input, Label, Select } from '@libre/ui'
import { ChevronRight, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { NO_KEY, presetOf } from '../../../shared/providerPresets'
import { ErrorNote } from '../../ErrorNote'
import { PROVIDER_KINDS } from '../../providers'
import { useAction } from '../../useAction'
import { WeakStorageQuestion } from '../WeakStorageQuestion'
import { freeBadge, type ModelList } from './ModelPicker'

/**
 * One provider: its key, a test call, and its details. Each provider has exactly one key; every
 * agent that uses one of its models uses that key.
 */
export function ProviderCard({
  provider,
  stored,
  testModel,
  list,
  loadList,
  onKeyStored,
  onSave,
  onRemove,
}: {
  provider: ProviderConfig
  stored: boolean
  /** A model an agent already uses from this provider, to test the key with. */
  testModel: string
  list: ModelList | undefined
  loadList: () => void
  onKeyStored: () => Promise<void>
  onSave: (next: ProviderConfig) => Promise<void>
  onRemove: () => Promise<void>
}) {
  const { error, run } = useAction()
  const preset = presetOf(provider)
  const [key, setKey] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [model, setModel] = useState(testModel)
  const [test, setTest] = useState<KeyTestResult | 'running' | null>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(provider)

  const firstListed = list?.status === 'ok' ? (list.models[0] ?? '') : ''
  const modelToTest = (model.trim() || firstListed).trim()

  const testWith = async (modelId: string) => {
    setTest('running')
    try {
      setTest(await window.libre.invoke('keys:test', { providerId: provider.id, modelId }))
    } catch (e) {
      setTest(null)
      throw e
    }
  }

  const saveKey = (allowWeak: boolean) =>
    run(async () => {
      setTest(null)
      const result = await window.libre.invoke('keys:set', {
        providerId: provider.id,
        key: preset?.noKey ? NO_KEY : key.trim(),
        ...(allowWeak ? { allowWeak } : {}),
      })
      // Not stored and weak: nothing was saved yet, so ask first.
      setConfirming(!result.stored && result.warning === 'weak_backend')
      if (!result.stored) return
      setKey('')
      await onKeyStored()
      loadList()
      if (modelToTest) await testWith(modelToTest)
    })

  const status =
    test === 'running'
      ? { text: 'Testing…', variant: 'muted' as const }
      : test?.ok
        ? { text: 'Works', variant: 'success' as const }
        : test && !test.ok
          ? { text: 'Test failed', variant: 'danger' as const }
          : stored
            ? { text: preset?.noKey ? 'Connected' : 'Key stored', variant: 'success' as const }
            : preset?.noKey
              ? { text: 'Not connected', variant: 'warning' as const }
              : { text: 'No key', variant: 'warning' as const }

  return (
    <section
      aria-label={`Provider ${provider.id}`}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3.5 shadow-xs"
    >
      <header className="flex flex-wrap items-center gap-2">
        <KeyRound aria-hidden className="size-4 text-muted-foreground" />
        <span className="text-sm font-semibold">{preset?.label ?? provider.id}</span>
        {preset && preset.id !== provider.id && (
          <span className="text-xs text-muted-foreground">named {provider.id}</span>
        )}
        <span className="text-xs text-muted-foreground">
          {preset?.blurb ??
            (provider.baseURL || PROVIDER_KINDS.find((k) => k.id === provider.kind)?.label)}
        </span>
        <Badge variant={status.variant} className="ml-auto">
          {status.text}
        </Badge>
      </header>
      <ErrorNote message={error} />

      {preset?.noKey ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {stored
              ? `Connected. ${preset.label} runs on this computer and needs no key.`
              : `${preset.label} runs on this computer and needs no key. Start it, then connect.`}
          </span>
          {!stored && (
            <Button variant="primary" onClick={() => saveKey(false)}>
              Connect
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium">
            API key
            <Input
              type="password"
              autoComplete="off"
              value={key}
              placeholder={
                stored
                  ? 'Stored. Paste a new key to replace it.'
                  : `Paste your ${preset?.label ?? provider.id} key`
              }
              onChange={(e) => {
                setKey(e.target.value)
                setConfirming(false)
              }}
            />
          </Label>
          <Button variant="primary" onClick={() => saveKey(false)} disabled={key.trim() === ''}>
            Save key
          </Button>
        </div>
      )}
      {preset?.keyPage && !stored && (
        <p className="text-xs text-muted-foreground">
          Get a key at{' '}
          <a href={preset.keyPage} target="_blank" rel="noreferrer" className="underline">
            {new URL(preset.keyPage).hostname}
          </a>
          . It is stored in your system's key store, never in a project file.
        </p>
      )}
      {confirming && (
        <WeakStorageQuestion onStore={() => saveKey(true)} onCancel={() => setConfirming(false)} />
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium">
          <span>Model to test with</span>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: loads the list when the field inside gets focus */}
          <div onFocus={loadList}>
            <Combobox
              aria-label="Model to test with"
              value={model}
              options={list?.status === 'ok' ? list.models : []}
              placeholder={firstListed || 'Such as the model an agent will use'}
              onChange={setModel}
              renderOption={freeBadge}
            />
          </div>
        </div>
        <Button
          onClick={() => run(() => testWith(modelToTest))}
          disabled={!stored || modelToTest === '' || test === 'running'}
        >
          Test
        </Button>
      </div>
      {test !== null && test !== 'running' && test.ok && (
        <p role="status" className="text-xs text-success">
          The key works with {modelToTest}.
        </p>
      )}
      {test !== null && test !== 'running' && !test.ok && (
        <ErrorNote message={`The test call failed: ${test.error ?? 'unknown reason'}`} />
      )}

      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setDraft(provider)
          setOpen(!open)
        }}
        className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight
          className={
            open ? 'size-3.5 rotate-90 transition-transform' : 'size-3.5 transition-transform'
          }
        />
        Details: name, type, family, server address
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t border-border pt-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Label className="flex flex-col gap-1 text-xs font-medium">
              Provider name
              <Input
                value={draft.id}
                onChange={(e) => setDraft({ ...draft, id: e.target.value })}
              />
            </Label>
            <Label className="flex flex-col gap-1 text-xs font-medium">
              Type
              <Select
                value={draft.kind}
                onChange={(e) =>
                  setDraft({ ...draft, kind: e.target.value as ProviderConfig['kind'] })
                }
              >
                {PROVIDER_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </Label>
            <Label className="flex flex-col gap-1 text-xs font-medium">
              Model family
              <Input
                value={draft.family}
                onChange={(e) => setDraft({ ...draft, family: e.target.value })}
              />
            </Label>
            <Label className="flex flex-col gap-1 text-xs font-medium">
              Server address
              <Input
                value={draft.baseURL ?? ''}
                placeholder={draft.kind === 'openai-compatible' ? 'Required' : 'Default'}
                onChange={(e) => setDraft({ ...draft, baseURL: e.target.value })}
              />
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            The family tells the claim checker which models are related. Changing the type or the
            server address deletes the stored key, so a key never goes to a new address.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => run(() => onSave(draft))}>
              Save details
            </Button>
            <Button size="sm" variant="danger" onClick={() => run(onRemove)}>
              Remove provider
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
