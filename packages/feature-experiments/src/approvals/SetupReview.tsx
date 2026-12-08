import type { ApprovalViewProps } from '@libre/contracts'
import { Button, CodeBlock, cn, Textarea, ValuePill } from '@libre/ui'
import { useState } from 'react'
import { type SetupProposal, SetupProposalSchema } from '../protocol'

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
 * Changing the setup goes through "Everything, or edit", which sends the same shape back.
 */
export function SetupReview({ approval, onRespond }: ApprovalViewProps) {
  const parsed = SetupProposalSchema.safeParse(approval.payload)
  const [tab, setTab] = useState<Script>('method.py')
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

  if (!parsed.success) return null
  const s = parsed.data
  const scripts = SCRIPTS.filter((x) => s.files[x.file] !== null)
  const current = s.files[tab] ?? s.files['method.py']

  return (
    <div className="exp-setup-review flex flex-col gap-3">
      <p className="m-0 text-sm leading-relaxed">
        {s.source === 'agent'
          ? 'The experiment agent wrote this setup for the gap '
          : 'The setup comes from your folder, for the gap '}
        <span className="font-medium">“{s.gap.description}”</span>. Approving locks the data,
        eval.py and the metric, then runs the baseline.
      </p>

      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-4">
        <Fact label="Metric">
          <ValuePill className="ml-0" tone="info">
            {s.goal === 'maximize' ? 'maximize' : 'minimize'} {s.metric}
          </ValuePill>
        </Fact>
        <Fact label="Python">{s.python}</Fact>
        <Fact label="Changes per job">{s.limits.runs}</Fact>
        <Fact label="Per run">
          {s.limits.minutesPerRun} min · {s.limits.memoryGb} GB · {s.limits.cpus} CPU
        </Fact>
        <Fact label="Network">
          <span className={cn(s.network.runs && 'font-medium text-warning-text')}>
            runs {s.network.runs ? 'on' : 'off'}
          </span>{' '}
          · prepare {s.network.prepare ? 'on' : 'off'}
        </Fact>
        <Fact label="Data">
          {s.data.files.length === 0
            ? 'none given'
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
          <div className="mb-0.5 font-medium text-muted-foreground">Notes from the agent</div>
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
          <Button size="sm" variant="primary" onClick={() => onRespond({ decision: 'approved' })}>
            Approve and run the baseline
          </Button>
          <Button size="sm" variant="ghost-muted" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
    </div>
  )
}
