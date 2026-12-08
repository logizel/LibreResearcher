import {
  AGENT_LABELS,
  type AgentId,
  AgentIdSchema,
  APP_SETTING_HELP,
  APP_SETTING_LABELS,
  type AppSettings,
  DEFAULT_JOB_CONCURRENCY,
  type KeysStatus,
  MAX_JOB_CONCURRENCY,
  type ModelAssignment,
  type ProviderConfig,
  SECRET_HELP,
  SECRET_LABELS,
  SecretIdSchema,
  type SecretsStatus,
  type Settings as SettingsData,
} from '@libre/contracts'
import { Button, Input, Label, PageHeader } from '@libre/ui'
import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  OTHER_SERVER,
  PROVIDER_PRESETS,
  type ProviderPreset,
  presetOf,
} from '../../shared/providerPresets'
import { ErrorNote } from '../ErrorNote'
import {
  AGENT_JOBS,
  checkerProblem,
  type ModelChoice,
  readChoice,
  type Slot,
  writeChoice,
} from '../modelChoice'
import { useAction } from '../useAction'
import { HelpNote } from './HelpNote'
import { SecretRow } from './SecretRow'
import { ModelPicker, useModelLists } from './settings/ModelPicker'
import { ProviderCard } from './settings/ProviderCard'

const appSettingIds = Object.keys(APP_SETTING_LABELS) as (keyof AppSettings)[]
const OTHER = OTHER_SERVER

/** Keeps only assignments whose providers still exist, so a removed provider can be saved. */
function pruneAssignments(
  assignments: ModelAssignment[],
  providers: ProviderConfig[],
  renamed: { from: string; to: string } | null = null,
): ModelAssignment[] {
  const ids = new Set(providers.map((p) => p.id))
  return assignments.flatMap((a) => {
    const models = a.models
      .map((m) => (renamed && m.providerId === renamed.from ? { ...m, providerId: renamed.to } : m))
      .filter((m) => ids.has(m.providerId))
    if (models.length === 0 || (a.agentId === 'claimChecker' && models.length !== 2)) return []
    return [{ ...a, models }]
  })
}

export function Settings() {
  const { error, run } = useAction()
  const [saved, setSaved] = useState<SettingsData | null>(null)
  const [keys, setKeys] = useState<KeysStatus | null>(null)
  const [secrets, setSecrets] = useState<SecretsStatus | null>(null)
  const [choice, setChoice] = useState<ModelChoice>({
    fallback: null,
    own: {},
    checker: [null, null],
  })
  const [modelsDirty, setModelsDirty] = useState(false)
  const [app, setApp] = useState<AppSettings>({})
  const [jobLimit, setJobLimit] = useState(String(DEFAULT_JOB_CONCURRENCY))
  const [notice, setNotice] = useState<{
    where: 'providers' | 'models' | 'more'
    text: string
  } | null>(null)
  const lists = useModelLists()

  const show = (settings: SettingsData) => {
    setSaved(settings)
    setChoice(readChoice(settings.assignments))
    setModelsDirty(false)
    setApp(settings.app ?? {})
    setJobLimit(String(settings.jobConcurrency ?? DEFAULT_JOB_CONCURRENCY))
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

  const providers = saved?.providers ?? []
  const stored = (id: string) => keys?.keys.some((k) => k.providerId === id && k.stored) ?? false
  const weak = keys !== null && ['basic_text', 'unknown'].includes(keys.backend)

  /** Saves settings with changed providers. Model choices that are not saved yet stay as typed. */
  const saveProviders = async (
    next: ProviderConfig[],
    renamed: { from: string; to: string } | null = null,
  ) => {
    if (!saved) return
    const ids = next.map((p) => p.id.trim())
    if (ids.some((id) => id === '')) throw new Error('Every provider needs a name.')
    if (new Set(ids).size < ids.length) throw new Error('Two providers have the same name.')
    const settings = {
      ...saved,
      providers: next,
      assignments: pruneAssignments(saved.assignments, next, renamed),
    }
    await window.libre.invoke('settings:set', settings)
    setSaved(settings)
    if (!modelsDirty) setChoice(readChoice(settings.assignments))
    await loadKeys()
  }

  const addPreset = (preset: ProviderPreset) =>
    run(async () => {
      setNotice(null)
      const existing = preset !== OTHER && providers.find((p) => presetOf(p)?.id === preset.id)
      if (existing) {
        setNotice({
          where: 'providers',
          text: `${preset.label} is already added, as ${existing.id}.`,
        })
        return
      }
      let id = preset.id
      for (let n = 2; providers.some((p) => p.id === id); n++) id = `${preset.id}-${n}`
      await saveProviders([
        ...providers,
        {
          id,
          kind: preset.kind,
          family: preset.family,
          ...(preset.baseURL ? { baseURL: preset.baseURL } : {}),
        },
      ])
      // The first provider becomes everyone's provider, so only the model is left to pick.
      if (!choice.fallback) setChoice((c) => ({ ...c, fallback: { providerId: id, modelId: '' } }))
      setNotice({
        where: 'providers',
        text: preset.noKey
          ? `${preset.label} is added. Press Connect in its card (no key needed), then pick a model below.`
          : `${preset.label} is added. Paste its key into its card.`,
      })
    })

  const editChoice = (next: ModelChoice) => {
    setChoice(next)
    setModelsDirty(true)
    setNotice(null)
  }

  const saveModels = () =>
    run(async () => {
      if (!saved) return
      setNotice(null)
      const problem = checkerProblem(choice, providers)
      if (problem) throw new Error(`Claim checker: ${problem}`)
      const next = { ...saved, assignments: writeChoice(choice) }
      await window.libre.invoke('settings:set', next)
      show(next)
      setNotice({ where: 'models', text: 'Models saved. New jobs use them.' })
    })

  const saveMore = () =>
    run(async () => {
      if (!saved) return
      setNotice(null)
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
      const next = { ...saved, app: Object.fromEntries(filled), jobConcurrency }
      await window.libre.invoke('settings:set', next)
      setSaved(next)
      setNotice({ where: 'more', text: 'Settings saved.' })
    })

  const testModelFor = (providerId: string) =>
    saved?.assignments.flatMap((a) => a.models).find((m) => m.providerId === providerId)?.modelId ??
    ''

  const pickerProps = {
    providers,
    lists: lists.lists,
    load: (id: string, again?: boolean) => void lists.load(id, again),
  }
  const agents = AgentIdSchema.options.filter((a) => a !== 'claimChecker')
  const setOwn = (agentId: AgentId, slots: Slot[] | null) => {
    const { [agentId]: _old, ...rest } = choice.own
    editChoice({ ...choice, own: slots ? { ...rest, [agentId]: slots } : rest })
  }
  const problem = checkerProblem(choice, providers)
  const noticeFor = (where: 'providers' | 'models' | 'more') =>
    notice?.where === where ? (
      <span role="status" className="text-sm text-muted-foreground">
        {notice.text}
      </span>
    ) : null

  return (
    <section className="app-screen">
      <PageHeader
        eyebrow="App"
        title="Settings"
        description="Two steps make the agents work: add the provider your key comes from and paste the key, then pick the model the agents use."
      />
      <p className="app-note">
        Prompts, including unpublished ideas, go to the provider you choose.
      </p>
      <ErrorNote message={error} />
      {weak && (
        <p className="app-warning">
          This computer has no secure key storage, so keys can only be stored without real
          encryption. You will be asked before that happens.
        </p>
      )}

      <h2>1. Providers and keys</h2>
      <p className="app-muted">
        A key belongs to a provider, not to an agent. A Groq key needs the Groq provider; every
        agent that uses a Groq model then uses that key.
      </p>
      {providers.map((p) => (
        <ProviderCard
          key={`${p.id}|${p.kind}|${p.baseURL ?? ''}`}
          provider={p}
          stored={stored(p.id)}
          testModel={testModelFor(p.id)}
          list={lists.lists[p.id]}
          loadList={() => void lists.load(p.id)}
          onKeyStored={async () => {
            lists.forget(p.id)
            await loadKeys()
          }}
          onSave={async (draft) => {
            const next = {
              ...draft,
              id: draft.id.trim(),
              family: draft.family.trim(),
              ...(draft.baseURL?.trim()
                ? { baseURL: draft.baseURL.trim() }
                : { baseURL: undefined }),
            }
            if (next.baseURL === undefined) delete next.baseURL
            if (next.kind === 'openai-compatible' && !next.baseURL) {
              throw new Error('An OpenAI-compatible server needs its address.')
            }
            await saveProviders(
              providers.map((x) => (x.id === p.id ? next : x)),
              next.id === p.id ? null : { from: p.id, to: next.id },
            )
            lists.forget(p.id)
          }}
          onRemove={() => saveProviders(providers.filter((x) => x.id !== p.id))}
        />
      ))}
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">
          {providers.length === 0 ? 'Add the provider of your key' : 'Add another provider'}
        </span>
        <div className="flex flex-wrap gap-2">
          {[...PROVIDER_PRESETS, OTHER].map((preset) => (
            <Button
              key={preset.id}
              variant="outline"
              size="sm"
              title={preset.blurb}
              onClick={() => addPreset(preset)}
            >
              <Plus />
              {preset.label}
              {preset.free && <span className="text-2xs font-semibold text-success">free</span>}
            </Button>
          ))}
        </div>
        {noticeFor('providers')}
      </div>

      <h2>2. Models</h2>
      {providers.length === 0 ? (
        <p className="app-muted">Add a provider first. Its models show up here.</p>
      ) : (
        <>
          <fieldset aria-label="Default model">
            <legend>Model for every agent</legend>
            <ModelPicker
              label="Default"
              value={choice.fallback}
              onChange={(fallback) => editChoice({ ...choice, fallback })}
              {...pickerProps}
            />
            <p className="app-muted">
              Every agent uses this model, unless you give it its own below.
            </p>
          </fieldset>

          <fieldset aria-label="Claim checker models">
            <legend>{AGENT_LABELS.claimChecker}</legend>
            <p className="app-muted">
              {AGENT_JOBS.claimChecker}. It asks two models from providers of different families,
              such as an OpenAI model and a Claude model, and keeps a claim only when both agree.
            </p>
            {[0, 1].map((i) => (
              <ModelPicker
                key={i}
                label={`Claim checker ${i + 1}`}
                value={choice.checker[i] ?? null}
                onChange={(m) =>
                  editChoice({
                    ...choice,
                    checker: (i === 0 ? [m, choice.checker[1]] : [choice.checker[0], m]) as [
                      Slot,
                      Slot,
                    ],
                  })
                }
                {...pickerProps}
              />
            ))}
            {problem && <p className="app-warning">{problem}</p>}
          </fieldset>

          <details className="rounded-xl border border-border px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium">
              Give an agent its own model ({Object.keys(choice.own).length} of {agents.length} do)
            </summary>
            <ul className="mt-3 flex flex-col divide-y divide-border">
              {agents.map((agentId) => {
                const own = choice.own[agentId]
                return (
                  <li key={agentId} className="flex flex-col gap-2 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{AGENT_LABELS[agentId]}</span>
                      <span className="text-xs text-muted-foreground">{AGENT_JOBS[agentId]}</span>
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        className="ml-auto"
                        onClick={() =>
                          setOwn(
                            agentId,
                            own ? null : [choice.fallback ? { ...choice.fallback } : null],
                          )
                        }
                      >
                        {own ? 'Use the default' : 'Use another model'}
                      </Button>
                    </div>
                    {own ? (
                      <>
                        {own.map((m, i) => (
                          <ModelPicker
                            // biome-ignore lint/suspicious/noArrayIndexKey: slots are fixed positions
                            key={i}
                            label={`${AGENT_LABELS[agentId]}${own.length > 1 ? ` ${i + 1}` : ''}`}
                            value={m}
                            onChange={(next) =>
                              setOwn(
                                agentId,
                                own.map((x, j) => (j === i ? next : x)),
                              )
                            }
                            {...pickerProps}
                          />
                        ))}
                        {agentId === 'gapFinder' && (
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            className="w-fit"
                            onClick={() => setOwn(agentId, [...own, null])}
                          >
                            <Plus />
                            Add a model (each one looks for gaps on its own)
                          </Button>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        Uses{' '}
                        {choice.fallback?.modelId
                          ? `${choice.fallback.modelId} from ${choice.fallback.providerId}`
                          : 'the default model'}
                        .
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          </details>

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={saveModels} disabled={!modelsDirty}>
              Save models
            </Button>
            {modelsDirty && <span className="text-sm text-warning-text">Not saved yet</span>}
            {noticeFor('models')}
          </div>
        </>
      )}

      <h2>3. Scholarly sources</h2>
      <p className="app-muted">
        Optional. Searches work without these; a key or an email address gives higher limits.
      </p>
      {appSettingIds.map((id) => (
        <div key={id} className="app-row">
          <Label>
            {APP_SETTING_LABELS[id]}
            <Input
              value={app[id] ?? ''}
              onChange={(e) => setApp({ ...app, [id]: e.target.value })}
            />
          </Label>
          <HelpNote help={APP_SETTING_HELP[id]} />
        </div>
      ))}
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

      <h2>4. Background jobs</h2>
      <div className="app-row">
        <Label>
          Jobs at the same time
          <Input
            type="number"
            min={1}
            max={MAX_JOB_CONCURRENCY}
            step={1}
            value={jobLimit}
            onChange={(e) => setJobLimit(e.target.value)}
          />
        </Label>
      </div>
      <p className="app-muted">
        More jobs at once finish sooner, but send more requests to your model providers and the
        scholarly sources at the same time. A new value counts for jobs that start after you save.
      </p>
      <div className="app-row">
        <Button variant="primary" onClick={saveMore}>
          Save settings
        </Button>
        {noticeFor('more')}
      </div>
    </section>
  )
}
