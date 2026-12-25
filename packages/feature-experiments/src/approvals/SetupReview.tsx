import type { ApprovalViewProps } from '@libre/contracts'
import { Alert, Button, CodeBlock, cn, Input, Label, Select, Textarea, ValuePill } from '@libre/ui'
import { useState } from 'react'
import {
  conditionLabel,
  DEFAULT_LIMITS,
  LIMIT_BOUNDS,
  type SetupProposal,
  SetupProposalSchema,
} from '../protocol'

type Script = keyof SetupProposal['files']
const SCRIPTS: { file: Script; what: string }[] = [
  { file: 'method.py', what: 'The method. The agent may change only this file.' },
  { file: 'eval.py', what: 'Locked. Scores each run in its own container.' },
  { file: 'prepare.py', what: 'Locked. Gets the data ready once, before the first run.' },
]

const bytes = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${(n / 1024).toFixed(1)} KB`
      : n < 1024 ** 3
        ? `${(n / 1024 ** 2).toFixed(1)} MB`
        : `${(n / 1024 ** 3).toFixed(2)} GB`

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-2xs font-medium text-muted-foreground">{label}</dt>
      <dd className="m-0 text-xs text-foreground">{children}</dd>
    </div>
  )
}

/**
 * `experiment_setup` in the Assistant and the Inbox: what will be locked (data, eval.py, metric),
 * how runs are limited, and the scripts themselves. Approve to lock it and start the baseline.
 * The metric, the goal and the run limits can be changed here; the answer is then `edited`, with
 * the same shape. Anything else can be changed as JSON under "Details" in the Inbox.
 */
export function SetupReview({ approval, onRespond }: ApprovalViewProps) {
  const parsed = SetupProposalSchema.safeParse(approval.payload)
  const [tab, setTab] = useState<Script>('method.py')
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [edits, setEdits] = useState<{
    metric?: string
    goal?: SetupProposal['goal']
    runs?: number
    minutesPerRun?: number
    repeats?: number
  }>({})

  if (!parsed.success) return null
  const original = parsed.data
  const s: SetupProposal = {
    ...original,
    metric: edits.metric ?? original.metric,
    goal: edits.goal ?? original.goal,
    limits: {
      ...original.limits,
      runs: edits.runs ?? original.limits.runs,
      minutesPerRun: edits.minutesPerRun ?? original.limits.minutesPerRun,
      repeats: edits.repeats ?? original.limits.repeats ?? DEFAULT_LIMITS.repeats,
    },
  }
  const changed = JSON.stringify(s) !== JSON.stringify(original)
  const check = SetupProposalSchema.safeParse(s)
  const problem = check.success
    ? null
    : check.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
  const compare = s.design === 'compare'
  const start = compare ? 'run the comparison' : 'run the baseline'
  const madeBy = original.files['prepare.py'] !== null
  const scripts = SCRIPTS.filter((x) => s.files[x.file] !== null)
  const current = s.files[tab] ?? s.files['method.py']

  return (
    <div className="exp-setup-review flex flex-col gap-3">
      <p className="m-0 text-sm leading-relaxed">
        {s.source === 'agent'
          ? 'The experiment agent wrote this setup for the gap '
          : 'The setup comes from your folder, for the gap '}
        <span className="font-medium">“{s.gap.description}”</span>. Approving locks the data,
        eval.py and the metric, then {compare ? 'runs the comparison' : 'runs the baseline'}.
      </p>

      {s.trial && (
        <Alert variant={s.trial.ok ? 'success' : 'warning'}>
          {s.trial.message}
          {s.trial.ok && ' That shows they work, not that the experiment is a good one.'}
        </Alert>
      )}

      {compare && s.conditions && (
        <div className="exp-conditions flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs">
          {s.question && <p className="m-0 text-sm font-medium">{s.question}</p>}
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {s.conditions.map((c) => (
              <li key={c.name}>
                <span className="font-medium">{c.name}</span>
                {c.description && <span className="text-muted-foreground">: {c.description}</span>}
                {c.settings.length > 1 && (
                  <div className="font-mono text-2xs text-muted-foreground">
                    tries{' '}
                    {c.settings.map((x) => conditionLabel({ ...c, name: '' }, x).trim()).join(' ')}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="m-0 text-muted-foreground">
            Each condition gets the same number of settings and the same seeds. Its best setting is
            measured again on fresh seeds. Check that only the thing you ask about differs.
          </p>
        </div>
      )}

      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-4">
        <Fact label="Metric">
          <ValuePill className="ml-0" tone="info">
            {s.goal === 'maximize' ? 'maximize' : 'minimize'} {s.metric}
          </ValuePill>
        </Fact>
        <Fact label="Python">{s.python}</Fact>
        {compare ? (
          <Fact label="Conditions">{s.conditions?.length}</Fact>
        ) : (
          <Fact label="Changes per job">{s.limits.runs}</Fact>
        )}
        {s.sanity && (
          <Fact label="A run counts only if">
            {s.sanity.metric} {s.sanity.op} {s.sanity.value}
          </Fact>
        )}
        <Fact label="Per run">
          {s.limits.minutesPerRun} min · {s.limits.memoryGb} GB · {s.limits.cpus} CPU ·{' '}
          {s.limits.repeats ?? DEFAULT_LIMITS.repeats} seeds
        </Fact>
        <Fact label="Network">
          <span className={cn(s.network.runs && 'font-medium text-warning-text')}>
            runs {s.network.runs ? 'on' : 'off'}
          </span>{' '}
          · prepare {s.network.prepare ? 'on' : 'off'}
        </Fact>
        <Fact label="Data">
          {s.data.files.length === 0
            ? madeBy
              ? 'made by prepare.py'
              : 'none given'
            : `${s.data.files.length} ${s.data.files.length === 1 ? 'file' : 'files'}, ${bytes(s.data.totalBytes)}`}
        </Fact>
        <Fact label="Packages">
          {s.requirements.length === 0 ? 'none' : `${s.requirements.length} pinned`}
        </Fact>
        <Fact label="Locked">data, eval.py, metric</Fact>
      </dl>

      {s.requirements.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
            Packages ({s.requirements.length})
          </summary>
          <p className="m-0 mt-1 break-words font-mono text-2xs leading-relaxed text-muted-foreground">
            {s.requirements.join('  ')}
          </p>
        </details>
      )}

      {s.notes.trim() && (
        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed">
          <div className="mb-0.5 font-medium text-muted-foreground">
            {s.source === 'agent' ? 'Notes from the agent' : 'Notes'}
          </div>
          <p className="m-0 whitespace-pre-wrap">{s.notes}</p>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <div role="tablist" aria-label="Scripts" className="flex gap-1">
          {scripts.map((x) => (
            <button
              key={x.file}
              type="button"
              role="tab"
              aria-selected={tab === x.file}
              onClick={() => setTab(x.file)}
              className={cn(
                'rounded-md px-2 py-1 font-mono text-xs transition-colors',
                tab === x.file
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
            >
              {x.file}
            </button>
          ))}
        </div>
        <p className="m-0 text-2xs text-muted-foreground">
          {SCRIPTS.find((x) => x.file === tab)?.what}
        </p>
        <CodeBlock code={current} filename={tab} maxHeight="18rem" />
      </div>

      <fieldset className="m-0 grid grid-cols-2 gap-3 rounded-lg border border-border p-3 sm:grid-cols-4">
        <legend className="px-1 text-2xs font-medium text-muted-foreground">
          Before you approve
        </legend>
        <Label className="flex flex-col gap-1 text-xs font-medium">
          Metric key
          <Input
            value={s.metric}
            onChange={(e) => setEdits({ ...edits, metric: e.target.value.trim() })}
            className="h-8 font-mono text-xs"
          />
        </Label>
        <Label className="flex flex-col gap-1 text-xs font-medium">
          Goal
          <Select
            value={s.goal}
            onChange={(e) => setEdits({ ...edits, goal: e.target.value as SetupProposal['goal'] })}
            className="h-8 text-xs"
          >
            <option value="maximize">maximize</option>
            <option value="minimize">minimize</option>
          </Select>
        </Label>
        {!compare && (
          <Label className="flex flex-col gap-1 text-xs font-medium">
            Changes per job
            <Input
              type="number"
              min={LIMIT_BOUNDS.runs.min}
              max={LIMIT_BOUNDS.runs.max}
              value={s.limits.runs}
              onChange={(e) => setEdits({ ...edits, runs: Number(e.target.value) })}
              className="h-8 text-xs"
            />
          </Label>
        )}
        <Label className="flex flex-col gap-1 text-xs font-medium">
          Seeds per method
          <Input
            type="number"
            min={LIMIT_BOUNDS.repeats.min}
            max={LIMIT_BOUNDS.repeats.max}
            value={s.limits.repeats ?? DEFAULT_LIMITS.repeats}
            onChange={(e) => setEdits({ ...edits, repeats: Number(e.target.value) })}
            className="h-8 text-xs"
          />
        </Label>
        <Label className="flex flex-col gap-1 text-xs font-medium">
          Minutes per run
          <Input
            type="number"
            min={LIMIT_BOUNDS.minutesPerRun.min}
            max={LIMIT_BOUNDS.minutesPerRun.max}
            value={s.limits.minutesPerRun}
            onChange={(e) => setEdits({ ...edits, minutesPerRun: Number(e.target.value) })}
            className="h-8 text-xs"
          />
        </Label>
        {problem && (
          <p role="alert" className="col-span-full m-0 text-xs text-danger">
            {problem}
          </p>
        )}
      </fieldset>

      {rejecting ? (
        <div className="flex flex-col gap-2">
          <Textarea
            aria-label="Why not"
            placeholder="What should change? The agent sees this reason, such as “use the 2023 split”."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-16 text-sm"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="danger"
              onClick={() =>
                onRespond({ decision: 'rejected', reason: reason.trim() || 'Rejected the setup' })
              }
            >
              Reject the setup
            </Button>
            <Button size="sm" variant="ghost-muted" onClick={() => setRejecting(false)}>
              Back
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={problem !== null}
            onClick={() =>
              onRespond(changed ? { decision: 'edited', value: s } : { decision: 'approved' })
            }
          >
            {changed ? `Approve my changes and ${start}` : `Approve and ${start}`}
          </Button>
          <Button size="sm" variant="ghost-muted" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
    </div>
  )
}
