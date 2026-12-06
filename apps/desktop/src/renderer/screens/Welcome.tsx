import type { ProjectCreateRequest, ProviderConfig } from '@libre/contracts'
import { Button } from '@libre/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import { ErrorNote } from '../ErrorNote'
import { PROVIDER_KINDS } from '../providers'
import {
  createProject,
  type PlanStart,
  planNotStarted,
  type SetupStatus,
  withFirstModel,
} from '../setup'
import { useAction } from '../useAction'
import { ProjectForm } from './ProjectForm'
import { WeakStorageQuestion } from './WeakStorageQuestion'

/** How the project step ended in this visit. */
type ProjectOutcome = { kind: 'created'; name: string; plan: PlanStart } | { kind: 'opened' }

/**
 * The guided first run: a model with a working key, then a project. It shows while either is
 * missing; every step can also be done in Settings and Projects, and the navigation stays open.
 */
export function Welcome({
  status,
  error,
  onChanged,
}: {
  /** Null until it is loaded. */
  status: SetupStatus | null
  /** Why the status could not be loaded. */
  error: string | null
  /** Settings, keys or the open project changed: load the status and the workspace again. */
  onChanged: () => Promise<void>
}) {
  const [outcome, setOutcome] = useState<ProjectOutcome | null>(null)

  if (status === null) {
    return (
      <section className="app-screen">
        <h1>Welcome to LibreResearcher</h1>
        <ErrorNote message={error} />
      </section>
    )
  }

  const step = !status.model ? 'model' : !status.project && !outcome ? 'project' : 'done'

  return (
    <section className="app-screen">
      <h1>Welcome to LibreResearcher</h1>
      <p>Two steps get you started: a model to work with, then a project for your topic.</p>
      <ErrorNote message={error} />

      <ol className="app-steps">
        <li className="app-card" aria-current={step === 'model' ? 'step' : undefined}>
          <h2>1. Choose a model</h2>
          {step === 'model' ? (
            <ModelStep onDone={onChanged} />
          ) : (
            <p className="app-muted">
              Done. A model with a stored key is set up. You can change models per agent in{' '}
              <Link to="/settings">Settings</Link>.
            </p>
          )}
        </li>

        <li className="app-card" aria-current={step === 'project' ? 'step' : undefined}>
          <h2>2. Start a project</h2>
          {step === 'project' && (
            <ProjectStep
              onDone={async (result) => {
                setOutcome(result)
                await onChanged()
              }}
            />
          )}
          {step === 'model' && (
            <p className="app-muted">Next, after the model: a project for your topic.</p>
          )}
          {step === 'done' && <ProjectDone outcome={outcome} />}
        </li>
      </ol>
    </section>
  )
}

function ModelStep({ onDone }: { onDone: () => Promise<void> }) {
  const { error, run } = useAction()
  const [kind, setKind] = useState<ProviderConfig['kind']>('openai')
  const [baseURL, setBaseURL] = useState('')
  const [modelId, setModelId] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  /** The provider the key was stored for, after a failed test, so it can be tested again. */
  const [failed, setFailed] = useState<{ providerId: string; error: string } | null>(null)
  /** Providers saved earlier in this visit, so a new choice replaces them for every agent. */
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

  /** One tiny call with the stored key. The step is done only when it works, or when skipped. */
  const test = async (providerId: string) => {
    setFailed(null)
    const result = await window.libre.invoke('keys:test', { providerId, modelId: modelId.trim() })
    if (result.ok) await onDone()
    else setFailed({ providerId, error: result.error ?? 'unknown reason' })
  }

  const save = (allowWeak: boolean) =>
    working(async () => {
      setConfirming(false)
      setFailed(null)
      if (key.trim() === '') throw new Error('Enter the API key.')
      const [settings, keys] = await Promise.all([
        window.libre.invoke('settings:get'),
        window.libre.invoke('keys:status'),
      ])
      const chosen = withFirstModel(settings, keys, { kind, baseURL, modelId }, tried)
      // The provider must be in settings before its key can be stored.
      await window.libre.invoke('settings:set', chosen.settings)
      setTried((list) => (list.includes(chosen.providerId) ? list : [...list, chosen.providerId]))
      const result = await window.libre.invoke('keys:set', {
        providerId: chosen.providerId,
        key: key.trim(),
        ...(allowWeak ? { allowWeak } : {}),
      })
      if (!result.stored) {
        // Nothing was saved: the computer has no secure key storage, so ask first.
        if (result.warning === 'weak_backend') setConfirming(true)
        else throw new Error('The key was not stored.')
        return
      }
      setKey('')
      await test(chosen.providerId)
    })

  return (
    <div className="app-form">
      <p className="app-note">
        Prompts, including unpublished ideas, go to the provider you choose.
      </p>
      <ErrorNote message={error} />
      <label>
        Provider
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as ProviderConfig['kind'])}
          disabled={busy}
        >
          {PROVIDER_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      {kind === 'openai-compatible' && (
        <label>
          Server address
          <input
            value={baseURL}
            placeholder="Such as http://localhost:11434/v1"
            onChange={(e) => setBaseURL(e.target.value)}
            disabled={busy}
          />
        </label>
      )}
      <label>
        Model name
        <input
          value={modelId}
          placeholder="As your provider writes it"
          onChange={(e) => setModelId(e.target.value)}
          disabled={busy}
        />
      </label>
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
          disabled={busy}
        />
      </label>
      <p className="app-muted">
        Every agent uses this model for now, except the claim checker: it needs two models of
        different families, which you can choose later in Settings. The key is tested with one small
        call.
      </p>
      <div className="app-row">
        <Button
          variant="primary"
          onClick={() => save(false)}
          disabled={busy || key.trim() === '' || modelId.trim() === ''}
        >
          Save and test
        </Button>
        {busy && <span role="status">Working…</span>}
      </div>
      {confirming && (
        <WeakStorageQuestion onStore={() => save(true)} onCancel={() => setConfirming(false)} />
      )}
      {failed && (
        <div className="app-form">
          <ErrorNote
            message={`The key is saved, but the test call failed (${failed.error}). Check the key and the model name. To use another key, enter it and press Save and test again.`}
          />
          <div className="app-row">
            <Button onClick={() => working(() => test(failed.providerId))} disabled={busy}>
              Test again
            </Button>
            <Button onClick={() => working(onDone)} disabled={busy}>
              Continue anyway
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function ProjectStep({ onDone }: { onDone: (outcome: ProjectOutcome) => Promise<void> }) {
  const { error, run } = useAction()
  const [busy, setBusy] = useState(false)

  const working = (action: () => Promise<void>) =>
    run(async () => {
      setBusy(true)
      try {
        await action()
      } finally {
        setBusy(false)
      }
    })

  const create = (req: ProjectCreateRequest) =>
    working(async () => {
      const { project, plan } = await createProject(req)
      await onDone({ kind: 'created', name: project.name, plan })
    })

  const openExisting = () =>
    working(async () => {
      const dir = await window.libre.invoke('project:pickDir')
      if (dir === null) return
      await window.libre.invoke('project:open', { dir })
      await onDone({ kind: 'opened' })
    })

  return (
    <div className="app-form">
      <p className="app-muted">
        The folder holds the project's database, its PDFs and its experiments. The planner starts at
        once: it drafts a research brief and search queries for your topic, and asks you to approve
        them.
      </p>
      <ErrorNote message={error} />
      <ProjectForm busy={busy} submitLabel="Create project and start planning" onSubmit={create} />
      <div className="app-row">
        <span className="app-muted">Already have a project?</span>
        <Button onClick={openExisting} disabled={busy}>
          Open a project folder…
        </Button>
      </div>
    </div>
  )
}

function ProjectDone({ outcome }: { outcome: ProjectOutcome | null }) {
  if (outcome?.kind === 'created' && !outcome.plan.ok) {
    return <ErrorNote message={planNotStarted(outcome.plan.error)} />
  }
  if (outcome?.kind === 'created') {
    return (
      <div className="app-form">
        <p role="status">
          {outcome.name} is created, and the planner is working. When its plan is ready, it waits
          for you in <Link to="/approvals">Approvals</Link>.
        </p>
        <p className="app-muted">
          Follow it in <Link to="/jobs">Jobs</Link>.
        </p>
      </div>
    )
  }
  return (
    <p className="app-muted" role="status">
      Done. Your projects are in <Link to="/projects">Projects</Link>.
    </p>
  )
}
