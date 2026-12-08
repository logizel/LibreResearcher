import {
  Alert,
  Badge,
  Button,
  CodeBlock,
  fieldClass,
  invoke,
  LoadingState,
  useApprovals,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import { SetupReview } from '../approvals/SetupReview'
import {
  DOCKER_DESKTOP_URL,
  DOCKER_LICENSE_URL,
  LINUX_AFTER_INSTALL,
  linuxGuidesFor,
} from '../help'
import {
  type DockerStatus,
  type GapsAnswer,
  JOB_TYPES,
  type RunSummary,
  type SetupSummary,
} from '../protocol'

const FINISHED = new Set(['succeeded', 'failed', 'cancelled'])
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

function Commands({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <CodeBlock
      className="exp-commands"
      code={lines.join('\n')}
      language="text"
      filename="Terminal"
      numbers={false}
    />
  )
}

function DockerCard({ status, reload }: { status: DockerStatus; reload: () => void }) {
  const [accepted, setAccepted] = useState(false)
  const { busy, error, run } = useAction()
  const jobs = useJobs()
  const installing = jobs.some((j) => j.type === JOB_TYPES.installDocker && !FINISHED.has(j.status))

  if (status.state === 'ready') {
    return (
      <p className="exp-docker text-sm text-text-muted">Docker {status.serverVersion} is ready.</p>
    )
  }

  const canInstall =
    status.state === 'missing' && (status.platform === 'darwin' || status.platform === 'win32')
  return (
    <section className="exp-docker space-y-3" aria-label="Docker">
      <Alert variant="warning">
        <div>
          <p className="font-medium">Experiments run in Docker, which is not ready.</p>
          <p className="text-sm">{status.detail}</p>
        </div>
      </Alert>
      {canInstall && (
        <div className="space-y-2">
          <p className="text-sm">
            The app can download Docker Desktop from docker.com and install it.
            {status.platform === 'darwin'
              ? ' macOS asks for your password once.'
              : ' It installs for your account only.'}
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              className="mt-0.5 accent-primary"
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            <span>
              I accept the{' '}
              <a href={DOCKER_LICENSE_URL} target="_blank" rel="noreferrer">
                Docker Subscription Service Agreement
              </a>
              . Docker Desktop is free for personal use, education, open source and small
              businesses; larger companies need a paid subscription.
            </span>
          </label>
          <Button
            variant="primary"
            disabled={!accepted || busy || installing}
            onClick={() =>
              run(() =>
                invoke('jobs:enqueue', {
                  module: 'experiments',
                  type: JOB_TYPES.installDocker,
                  input: { acceptLicense: true },
                }),
              )
            }
          >
            {installing ? 'Installing Docker Desktop…' : 'Install Docker Desktop'}
          </Button>
        </div>
      )}
      {status.state === 'missing' && status.platform === 'linux' && (
        <div className="space-y-3 text-sm">
          <p>Install Docker Engine with the steps for your system, then press Check again.</p>
          {linuxGuidesFor(status.distro).map((guide, index) => (
            <details key={guide.name} open={index === 0}>
              <summary>{guide.name}</summary>
              <Commands lines={guide.commands} />
              <a href={guide.url} target="_blank" rel="noreferrer">
                Full instructions
              </a>
            </details>
          ))}
          <p>Afterwards:</p>
          <Commands lines={LINUX_AFTER_INSTALL.commands} />
          <p>{LINUX_AFTER_INSTALL.note}</p>
        </div>
      )}
      {status.state === 'no-permission' && (
        <div className="space-y-2 text-sm">
          <Commands lines={LINUX_AFTER_INSTALL.commands.slice(1)} />
          <p>{LINUX_AFTER_INSTALL.note}</p>
        </div>
      )}
      {status.state === 'stopped' && (
        <p className="text-sm">
          {status.platform === 'linux'
            ? 'Start it with: sudo systemctl start docker'
            : 'Open Docker Desktop and wait until it says it is running.'}
        </p>
      )}
      {status.state === 'unsupported' && (
        <p className="text-sm">
          See the{' '}
          <a href={DOCKER_DESKTOP_URL} target="_blank" rel="noreferrer">
            Docker Desktop documentation
          </a>
          .
        </p>
      )}
      <Button onClick={reload}>Check again</Button>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </section>
  )
}

function StartCard({ dockerReady }: { dockerReady: boolean }) {
  const gaps = useFeatureCall<GapsAnswer>('experiments', 'gaps.list', {}, { topics: [] })
  const [gapId, setGapId] = useState<string>('')
  const { busy, error, run } = useAction()
  const selected = gapId || gaps.data?.chosenId || gaps.data?.gaps[0]?.id || ''

  const start = (sourceDir?: string) =>
    invoke('jobs:enqueue', {
      module: 'experiments',
      type: JOB_TYPES.start,
      input: sourceDir ? { gapId: selected, sourceDir } : { gapId: selected },
    })

  const fromFolder = () =>
    run(async () => {
      const dir = await invoke('project:pickDir')
      if (dir) await start(dir)
    })

  if (gaps.error || gaps.data?.error) {
    return (
      <p role="alert" className="text-danger text-sm">
        {gaps.error ?? gaps.data?.error}
      </p>
    )
  }
  if (!gaps.data) return <LoadingState label="Loading gaps" timer={false} />
  if (gaps.data.gaps.length === 0) return <p className="text-sm">Choose a gap in Ideas first.</p>

  return (
    <section className="exp-start space-y-3" aria-label="New experiment">
      <h2 className="text-base font-semibold">New experiment</h2>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Gap
        <select
          className={`exp-gap ${fieldClass} h-8 font-normal`}
          value={selected}
          onChange={(e) => setGapId(e.target.value)}
        >
          {gaps.data.gaps.map((gap) => (
            <option key={gap.id} value={gap.id}>
              {gap.id === gaps.data?.chosenId ? '★ ' : ''}
              {gap.description}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-text-muted">
        The setup (data, eval.py, metric and the first method) is shown in Approvals before anything
        runs. Give a folder with method.py, eval.py and optionally prepare.py, requirements.txt and
        data/, or let the agent draft it.
      </p>
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={!dockerReady || busy || !selected}
          onClick={() => run(() => start())}
        >
          Let the agent draft it
        </Button>
        <Button disabled={!dockerReady || busy || !selected} onClick={fromFolder}>
          Use my folder…
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </section>
  )
}

function RunLog({ runId }: { runId: string }) {
  const log = useFeatureCall<{ text: string; truncated: boolean }>(
    'experiments',
    'run.log',
    { runId },
    { topics: ['runs'] },
  )
  if (log.error) return <p role="alert">{log.error}</p>
  if (!log.data) return <LoadingState label="Loading the log" timer={false} />
  return (
    <div className="exp-log space-y-1">
      {log.data.truncated && (
        <p className="text-xs text-text-muted">Only the end of the log is shown.</p>
      )}
      <CodeBlock code={log.data.text || 'The log is empty.'} language="text" filename="run.log" />
    </div>
  )
}

function Runs({ setup }: { setup: SetupSummary }) {
  const runs = useFeatureCall<RunSummary[]>(
    'experiments',
    'runs.list',
    { setupId: setup.id },
    { topics: ['runs'] },
  )
  const [open, setOpen] = useState<string | null>(null)
  if (runs.error) return <p role="alert">{runs.error}</p>
  if (!runs.data) return <LoadingState label="Loading runs" timer={false} />
  if (runs.data.length === 0) return <p className="text-sm text-text-muted">No runs yet.</p>
  return (
    <table className="exp-runs w-full text-sm">
      <thead>
        <tr>
          <th>#</th>
          <th>Change</th>
          <th>{setup.metric}</th>
          <th>Result</th>
          <th>Time</th>
        </tr>
      </thead>
      <tbody>
        {runs.data.map((run) => (
          <tr key={run.id} className="align-top">
            <td>{run.seq}</td>
            <td>
              <button
                type="button"
                className="exp-run-toggle text-left underline"
                onClick={() => setOpen(open === run.id ? null : run.id)}
              >
                {run.rationale}
              </button>
              {run.error && <p className="text-danger">{run.error}</p>}
              {open === run.id && (
                <div className="space-y-2">
                  {run.methodDiff && (
                    <CodeBlock
                      className="exp-diff"
                      code={run.methodDiff}
                      language="diff"
                      filename="method.py"
                    />
                  )}
                  <RunLog runId={run.id} />
                </div>
              )}
            </td>
            <td>{run.metrics[setup.metric] ?? '—'}</td>
            <td>
              <Badge
                variant={run.kept ? 'success' : run.status === 'succeeded' ? 'muted' : 'danger'}
              >
                {run.kept
                  ? 'kept'
                  : run.status === 'succeeded'
                    ? 'discarded'
                    : run.status === 'timed_out'
                      ? 'timed out'
                      : 'failed'}
              </Badge>
            </td>
            <td>{Math.round(run.durationMs / 1000)} s</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function SetupCard({ setup, dockerReady }: { setup: SetupSummary; dockerReady: boolean }) {
  const { busy, error, run } = useAction()
  const more = () =>
    run(() =>
      invoke('jobs:enqueue', {
        module: 'experiments',
        type: JOB_TYPES.experiment,
        input: { gapId: setup.gapId },
      }),
    )
  const variant =
    setup.status === 'ready'
      ? 'success'
      : setup.status === 'failed' || setup.status === 'rejected'
        ? 'danger'
        : 'warning'
  return (
    <article className="exp-setup space-y-2 rounded border border-border p-3">
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{setup.gapDescription}</h3>
        <Badge variant={variant}>{setup.status}</Badge>
      </header>
      <p className="text-sm text-text-muted">
        {setup.goal === 'maximize' ? 'Maximize' : 'Minimize'} {setup.metric}
        {setup.best ? ` · best ${setup.best.value}` : ''} · {setup.limits.runs} changes per job,{' '}
        {setup.limits.minutesPerRun} min, {setup.limits.memoryGb} GB, {setup.limits.cpus} CPUs ·
        network during runs {setup.network.runs ? 'on' : 'off'}
        {setup.pythonVersion ? ` · Python ${setup.pythonVersion}` : ''}
      </p>
      {setup.datasetHash && (
        <p className="exp-hashes text-xs text-text-muted break-all">
          Locked data {setup.datasetHash.slice(0, 16)}… · eval.py{' '}
          {setup.evalScriptHash?.slice(0, 16)}…
        </p>
      )}
      {setup.error && (
        <p role="alert" className="text-danger text-sm">
          {setup.error}
        </p>
      )}
      <Runs setup={setup} />
      {setup.status === 'ready' && (
        <Button disabled={!dockerReady || busy} onClick={more}>
          Try more changes
        </Button>
      )}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </article>
  )
}

/** Setups the experiment agent proposed, waiting for the researcher's approval. */
function PendingSetups() {
  const approvals = useApprovals()
  const { error, run } = useAction()
  const pending = approvals.filter((a) => a.kind === 'experiment_setup' && a.status === 'pending')
  if (pending.length === 0) return null
  return (
    <section aria-label="Setups waiting for you" className="space-y-3">
      <h2 className="text-base font-semibold">Waiting for your approval</h2>
      {pending.map((approval) => (
        <article
          key={approval.id}
          className="rounded-xl border border-warning/40 bg-warning/5 p-3.5"
        >
          <SetupReview
            approval={approval}
            onRespond={(answer) =>
              run(() => invoke('approvals:respond', { ...answer, id: approval.id }))
            }
          />
        </article>
      ))}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </section>
  )
}

/** The experiments area: Docker, starting an experiment, and the log of every run. */
export function Home() {
  const [check, setCheck] = useState(0)
  const docker = useFeatureCall<DockerStatus>(
    'experiments',
    'docker.status',
    { check },
    { topics: ['docker'] },
  )
  const setups = useFeatureCall<SetupSummary[]>(
    'experiments',
    'setups.list',
    {},
    { topics: ['setups', 'runs'] },
  )
  const jobs = useJobs()
  const running = jobs.filter((j) => j.module === 'experiments' && !FINISHED.has(j.status))
  const dockerReady = docker.data?.state === 'ready'
  const reload = () => setCheck((n) => n + 1)

  return (
    <section className="exp-home space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Experiments</h1>
        <p className="text-text-muted">
          The agent changes only the method. The data, eval.py and the metric are locked, and every
          run is logged.
        </p>
        <p className="text-xs text-text-muted">
          Runs have no GPU: Docker cannot use the GPU on macOS, and large experiments may need a GPU
          this computer lacks.
        </p>
      </div>
      {docker.error && (
        <p role="alert" className="text-danger">
          {docker.error}
        </p>
      )}
      {docker.data && <DockerCard status={docker.data} reload={reload} />}
      {running.length > 0 && (
        <p className="text-sm">
          {running.length} experiment job{running.length === 1 ? '' : 's'} running. The Jobs screen
          shows what each is doing.
        </p>
      )}
      <PendingSetups />
      <StartCard dockerReady={dockerReady} />
      <section className="space-y-3" aria-label="Experiment log">
        <h2 className="text-base font-semibold">Experiment log</h2>
        {setups.error && <p role="alert">{setups.error}</p>}
        {setups.data?.length === 0 && (
          <p className="text-sm text-text-muted">No experiments yet.</p>
        )}
        {setups.data?.map((setup) => (
          <SetupCard key={setup.id} setup={setup} dockerReady={dockerReady} />
        ))}
      </section>
    </section>
  )
}
