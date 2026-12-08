import type { ProjectCreateRequest } from '@libre/contracts'
import { Button, buttonVariants } from '@libre/ui'
import { ArrowRight, Check } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { ErrorNote } from '../ErrorNote'
import { createProject, type PlanStart, planNotStarted, type SetupStatus } from '../setup'
import { useAction } from '../useAction'
import { ConnectModelForm } from './ConnectModel'
import { ProjectForm } from './ProjectForm'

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
          <StepTitle n={1} done={step !== 'model'}>
            Choose a model
          </StepTitle>
          {step === 'model' ? (
            <ConnectModelForm onDone={onChanged} />
          ) : (
            <p className="app-muted">
              Done. A model with a stored key is set up. You can change models per agent in{' '}
              <Link to="/settings">Settings</Link>.
            </p>
          )}
        </li>

        <li className="app-card" aria-current={step === 'project' ? 'step' : undefined}>
          <StepTitle n={2} done={step === 'done'}>
            Start a project
          </StepTitle>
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
      {step === 'done' && (
        <Link
          to="/assistant"
          className={buttonVariants({ variant: 'primary' })}
          // The screen underlines its links; a button-styled link should not be.
          style={{ textDecoration: 'none', alignSelf: 'flex-start' }}
        >
          Go to the Assistant
          <ArrowRight aria-hidden />
        </Link>
      )}
    </section>
  )
}

/** A step's heading: its number, or a check once it is done. */
function StepTitle({ n, done, children }: { n: number; done: boolean; children: string }) {
  return (
    <h2 className="flex items-center gap-2.5" aria-label={`${n}. ${children}`}>
      <span
        aria-hidden
        className={
          done
            ? 'grid size-6 place-items-center rounded-full bg-success/15 text-success'
            : 'grid size-6 place-items-center rounded-full bg-muted text-xs font-semibold text-muted-foreground'
        }
      >
        {done ? <Check className="size-3.5" /> : n}
      </span>
      {children}
    </h2>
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
          for you in the <Link to="/assistant">Assistant</Link> and the{' '}
          <Link to="/approvals">Inbox</Link>.
        </p>
        <p className="app-muted">
          Follow it in <Link to="/jobs">Activity</Link>.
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
