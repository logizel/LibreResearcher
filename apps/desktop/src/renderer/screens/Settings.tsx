import {
  AGENT_LABELS,
  AgentIdSchema,
  APP_SETTING_HELP,
  APP_SETTING_LABELS,
  type AppSettings,
  DEFAULT_JOB_CONCURRENCY,
  type KeysStatus,
  MAX_JOB_CONCURRENCY,
  type ModelAssignment,
  type ModelRef,
  type ProviderConfig,
  SECRET_HELP,
  SECRET_LABELS,
  SecretIdSchema,
  type SecretsStatus,
  type Settings as SettingsData,
} from '@libre/contracts'
import { Button } from '@libre/ui'
import { useEffect, useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'
import { HelpNote } from './HelpNote'
import { KeyRow } from './KeyRow'
import { SecretRow } from './SecretRow'

type Agent = ModelAssignment['agentId']

const KINDS: { id: ProviderConfig['kind']; label: string; family: string }[] = [
  { id: 'openai', label: 'OpenAI', family: 'gpt' },
  { id: 'anthropic', label: 'Anthropic', family: 'claude' },
  { id: 'google', label: 'Google', family: 'gemini' },
  { id: 'openai-compatible', label: 'OpenAI-compatible server', family: '' },
]
const familyOf = (kind: ProviderConfig['kind']) => KINDS.find((k) => k.id === kind)?.family ?? ''

const appSettingIds = Object.keys(APP_SETTING_LABELS) as (keyof AppSettings)[]

const replaceAt = <T,>(list: T[], index: number, item: T) =>
  list.map((x, i) => (i === index ? item : x))

/** A provider being edited. `rowId` keeps its row stable while its name is typed. */
type ProviderRow = ProviderConfig & { rowId: string }

/** How many model slots an agent shows. Two for the claim checker, as it needs exactly two. */
function slots(agentId: Agent, models: ModelRef[]): (ModelRef | null)[] {
  if (agentId === 'claimChecker') return [models[0] ?? null, models[1] ?? null]
  // The gap finder may use several models, so it always offers one more.
  if (agentId === 'gapFinder') return [...models, null]
  return [models[0] ?? null]
}

export function Settings() {
  const { error, run } = useAction()
  const [saved, setSaved] = useState<SettingsData | null>(null)
  const [providers, setProviders] = useState<ProviderRow[]>([])
  const [models, setModels] = useState<Partial<Record<Agent, (ModelRef | null)[]>>>({})
  const [app, setApp] = useState<AppSettings>({})
  const [jobLimit, setJobLimit] = useState(String(DEFAULT_JOB_CONCURRENCY))
  const [secrets, setSecrets] = useState<SecretsStatus | null>(null)
  const [keys, setKeys] = useState<KeysStatus | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const show = (settings: SettingsData) => {
    setSaved(settings)
    setApp(settings.app ?? {})
    setJobLimit(String(settings.jobConcurrency ?? DEFAULT_JOB_CONCURRENCY))
    setProviders(settings.providers.map((p) => ({ ...p, rowId: crypto.randomUUID() })))
    setModels(
      Object.fromEntries(settings.assignments.map((a) => [a.agentId, slots(a.agentId, a.models)])),
    )
  }
  const loadKeys = async () => setKeys(await window.libre.invoke('keys:status'))
  const loadSecrets = async () => setSecrets(await window.libre.invoke('secrets:status'))

  // biome-ignore lint/correctness/useExhaustiveDependencies: load once
  useEffect(() => {
    void run(async () => {
      show(await window.libre.invoke('settings:get'))
      await loadKeys()
      await loadSecrets()
    })
  }, [])

  const addProvider = () =>
    setProviders([
      ...providers,
      { rowId: crypto.randomUUID(), id: '', kind: 'openai', family: familyOf('openai') },
    ])

  const editProvider = (index: number, change: Partial<ProviderConfig>) => {
    const old = providers[index]
    if (!old) return
    const next = { ...old, ...change }
    if (change.kind && old.family === familyOf(old.kind)) next.family = familyOf(change.kind)
    setProviders(replaceAt(providers, index, next))
  }

  const editModel = (agentId: Agent, index: number, ref: ModelRef | null) => {
    const current = models[agentId] ?? slots(agentId, [])
    setModels({ ...models, [agentId]: replaceAt(current, index, ref) })
  }

  const save = () =>
    run(async () => {
      setNotice(null)
      const trimmed = providers.map(({ rowId: _rowId, baseURL, ...p }) => ({
        ...p,
        id: p.id.trim(),
        family: p.family.trim(),
        ...(baseURL?.trim() ? { baseURL: baseURL.trim() } : {}),
      }))
      if (trimmed.some((p) => p.id === '')) throw new Error('Every provider needs a name.')
      if (new Set(trimmed.map((p) => p.id)).size < trimmed.length) {
        throw new Error('Two providers have the same name.')
      }
      const assignments = AgentIdSchema.options.flatMap((agentId) => {
        const chosen = (models[agentId] ?? []).flatMap((m) =>
          m?.modelId.trim() ? [{ ...m, modelId: m.modelId.trim() }] : [],
        )
        return chosen.length > 0 ? [{ agentId, models: chosen }] : []
      })
      const filled = Object.entries(app).flatMap(([id, value]) =>
        value?.trim() ? [[id, value.trim()]] : [],
      )
      const jobConcurrency = Number(jobLimit.trim())
      if (
        !Number.isInteger(jobConcurrency) ||
        jobConcurrency < 1 ||
        jobConcurrency > MAX_JOB_CONCURRENCY
      ) {
        throw new Error(
          `Jobs at the same time must be a whole number from 1 to ${MAX_JOB_CONCURRENCY}.`,
        )
      }
      const next = {
        providers: trimmed,
        assignments,
        app: Object.fromEntries(filled),
        jobConcurrency,
      }
      await window.libre.invoke('settings:set', next)
      show(next)
      await loadKeys()
      setNotice('Settings saved.')
    })

  const weak = keys !== null && ['basic_text', 'unknown'].includes(keys.backend)

  return (
    <section className="app-screen">
      <h1>Settings</h1>
      <p className="app-note">
        Prompts, including unpublished ideas, go to the provider you choose.
      </p>
      <ErrorNote message={error} />

      <h2>Providers</h2>
      {providers.map((p, i) => (
        <div key={p.rowId} className="app-row">
          <label>
            Provider name
            <input value={p.id} onChange={(e) => editProvider(i, { id: e.target.value })} />
          </label>
          <label>
            Type
            <select
              value={p.kind}
              onChange={(e) => editProvider(i, { kind: e.target.value as ProviderConfig['kind'] })}
            >
              {KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Model family
            <input value={p.family} onChange={(e) => editProvider(i, { family: e.target.value })} />
          </label>
          <label>
            Server address
            <input
              value={p.baseURL ?? ''}
              placeholder={p.kind === 'openai-compatible' ? 'Required' : 'Default'}
              onChange={(e) => editProvider(i, { baseURL: e.target.value })}
            />
          </label>
          <Button
            variant="danger"
            onClick={() => setProviders(providers.filter((x) => x.rowId !== p.rowId))}
          >
            Remove
          </Button>
        </div>
      ))}
      <p className="app-muted">
        Removing a provider, or changing its type or server address, deletes its stored key.
      </p>
      <div className="app-row">
        <Button onClick={addProvider}>Add provider</Button>
      </div>

      <h2>Models</h2>
      <p className="app-muted">
        The claim checker needs two models from providers of different families.
      </p>
      {AgentIdSchema.options.map((agentId) => (
        <fieldset key={agentId} className="app-row">
          <legend>{AGENT_LABELS[agentId]}</legend>
          {(models[agentId] ?? slots(agentId, [])).map((ref, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: slots are fixed positions
            <div key={i} className="app-row">
              <select
                aria-label={`${AGENT_LABELS[agentId]} provider ${i + 1}`}
                value={ref?.providerId ?? ''}
                onChange={(e) =>
                  editModel(
                    agentId,
                    i,
                    e.target.value === ''
                      ? null
                      : { providerId: e.target.value, modelId: ref?.modelId ?? '' },
                  )
                }
              >
                <option value="">Not set</option>
                {providers
                  .filter((p) => p.id !== '')
                  .map((p) => (
                    <option key={p.rowId} value={p.id}>
                      {p.id}
                    </option>
                  ))}
              </select>
              <input
                aria-label={`${AGENT_LABELS[agentId]} model ${i + 1}`}
                placeholder="Model name"
                disabled={ref === null}
                value={ref?.modelId ?? ''}
                onChange={(e) => ref && editModel(agentId, i, { ...ref, modelId: e.target.value })}
              />
            </div>
          ))}
        </fieldset>
      ))}

      <h2>Scholarly sources</h2>
      {appSettingIds.map((id) => (
        <div key={id} className="app-row">
          <label>
            {APP_SETTING_LABELS[id]}
            <input
              value={app[id] ?? ''}
              onChange={(e) => setApp({ ...app, [id]: e.target.value })}
            />
          </label>
          <HelpNote help={APP_SETTING_HELP[id]} />
        </div>
      ))}

      <h2>Background jobs</h2>
      <div className="app-row">
        <label>
          Jobs at the same time
          <input
            type="number"
            min={1}
            max={MAX_JOB_CONCURRENCY}
            step={1}
            value={jobLimit}
            onChange={(e) => setJobLimit(e.target.value)}
          />
        </label>
      </div>
      <p className="app-muted">
        More jobs at once finish sooner, but send more requests to your model providers and the
        scholarly sources at the same time. A new value counts for jobs that start after you save.
      </p>

      <div className="app-row">
        <Button variant="primary" onClick={save}>
          Save settings
        </Button>
        {notice && <span role="status">{notice}</span>}
      </div>

      <h2>API keys</h2>
      {weak && (
        <p className="app-warning">
          This computer has no secure key storage, so keys can only be stored without real
          encryption. You will be asked before that happens.
        </p>
      )}
      {saved?.providers.length === 0 && <p>Add a provider first.</p>}
      {saved?.providers.map((p) => (
        <KeyRow
          key={p.id}
          providerId={p.id}
          stored={keys?.keys.some((k) => k.providerId === p.id && k.stored) ?? false}
          suggestedModel={
            saved.assignments.flatMap((a) => a.models).find((m) => m.providerId === p.id)
              ?.modelId ?? ''
          }
          onStored={loadKeys}
        />
      ))}

      <h2>Source keys</h2>
      {SecretIdSchema.options.map((id) => (
        <SecretRow
          key={id}
          id={id}
          label={SECRET_LABELS[id]}
          help={SECRET_HELP[id]}
          stored={secrets?.secrets.some((s) => s.id === id && s.stored) ?? false}
          onChanged={loadSecrets}
        />
      ))}
    </section>
  )
}
