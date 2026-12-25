import {
  Alert,
  Badge,
  Button,
  CodeBlock,
  invoke,
  Label,
  Textarea,
  useApprovals,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useState } from 'react'
import { StatementReview, statementProblem } from '../approvals/StatementReview'
import { type AttemptSummary, JOB_TYPES, type ProofSummary } from '../protocol'
import { useAction } from './useAction'

const FINISHED = new Set(['succeeded', 'failed', 'cancelled'])

const STATUS: Record<
  ProofSummary['status'] | 'stopped',
  { label: string; variant: 'success' | 'warning' | 'danger' | 'muted'; note: string | null }
> = {
  verified: {
    label: 'Proved',
    variant: 'success',
    note: null,
  },
  checking: { label: 'Looking for a proof', variant: 'muted', note: null },
  stopped: {
    label: 'Stopped',
    variant: 'warning',
    note: 'The job ended before it had an answer. Activity shows why. Start it again to go on.',
  },
  unproven: {
    label: 'No proof found',
    variant: 'warning',
    note: 'This does not mean that the theorem is false. The paper cannot cite it.',
  },
  invalid: {
    label: 'Statement not valid',
    variant: 'danger',
    note: 'Lean could not read the statement, so nothing was proved.',
  },
}

function StartProof({ close }: { close: () => void }) {
  const [statement, setStatement] = useState('')
  const [claim, setClaim] = useState('')
  const [proof, setProof] = useState('')
  const { busy, error, run } = useAction()
  const problem = statement.trim() ? statementProblem(statement) : null

  const start = () =>
    run(async () => {
      await invoke('jobs:enqueue', {
        module: 'experiments',
        type: JOB_TYPES.prove,
        input: {
          ...(statement.trim() ? { statement: statement.trim() } : {}),
          ...(claim.trim() ? { claim: claim.trim() } : {}),
          ...(statement.trim() && proof.trim() ? { proof: proof.trim() } : {}),
        },
      })
      close()
    })

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <Label className="flex flex-col gap-1 text-xs font-medium">
        What it says in plain English
        <Textarea
          value={claim}
          placeholder="For all real numbers a and b, 2ab is at most a² + b²."
          onChange={(e) => setClaim(e.target.value)}
          className="min-h-14 text-sm"
        />
      </Label>
      <Label className="flex flex-col gap-1 text-xs font-medium">
        Lean statement (optional). Without one, the prover writes it, and you check it.
        <Textarea
          value={statement}
          spellCheck={false}
          placeholder="theorem my_theorem (n : ℕ) : n + 0 = n"
          onChange={(e) => setStatement(e.target.value)}
          className="min-h-28 font-mono text-xs"
        />
      </Label>
      <Label className="flex flex-col gap-1 text-xs font-medium">
        Your own proof of the Lean statement (optional). Without one, the prover looks for one.
        <Textarea
          value={proof}
          spellCheck={false}
          onChange={(e) => setProof(e.target.value)}
          className="min-h-14 font-mono text-xs"
        />
      </Label>
      {(problem || error) && (
        <p role="alert" className="m-0 text-xs text-danger">
          {problem ?? error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={busy || !(statement.trim() || claim.trim()) || problem !== null}
          onClick={() => void start()}
        >
          Start
        </Button>
        <Button variant="ghost-muted" onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

/** Theorem statements waiting for the researcher's approval. */
function PendingStatements() {
  const pending = useApprovals().filter((a) => a.kind === 'theorem' && a.status === 'pending')
  const { error, run } = useAction()
  if (pending.length === 0) return null
  return (
    <section aria-label="Statements waiting for you" className="space-y-3">
      {pending.map((approval) => (
        <div key={approval.id} className="rounded-xl border border-warning/40 bg-warning/5 p-3.5">
          <StatementReview
            approval={approval}
            onRespond={(answer) =>
              run(() => invoke('approvals:respond', { ...answer, id: approval.id }))
            }
          />
        </div>
      ))}
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
    </section>
  )
}

function Attempts({ proofId }: { proofId: string }) {
  const attempts = useFeatureCall<AttemptSummary[]>(
    'experiments',
    'proof.attempts',
    { proofId },
    { topics: ['proofs'] },
  )
  if (attempts.error) return <Alert variant="error">{attempts.error}</Alert>
  return (
    <ol className="m-0 list-none space-y-3 p-0">
      {attempts.data?.map((a) => (
        <li key={a.seq} className="space-y-1.5 text-xs">
          <p className="m-0">
            <span className="font-medium">Attempt {a.seq}</span> by {a.proposedBy?.modelId ?? 'you'}
            , checked in {Math.max(1, Math.round(a.durationMs / 1000))} s:{' '}
            {a.verified ? 'accepted.' : (a.reason ?? 'refused.')}
          </p>
          <CodeBlock code={a.proof} filename="Proof" language="text" maxHeight="12rem" />
          {a.errors && (
            <CodeBlock code={a.errors} filename="Lean" language="text" maxHeight="12rem" />
          )}
        </li>
      ))}
    </ol>
  )
}

function ProofCard({ proof }: { proof: ProofSummary }) {
  const [open, setOpen] = useState(false)
  const job = useJobs().find((j) => j.id === proof.jobId)
  const running = job !== undefined && !FINISHED.has(job.status)
  const status = STATUS[proof.status === 'checking' && !running ? 'stopped' : proof.status]
  return (
    <article className="exp-proof space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 font-mono text-sm font-semibold">{proof.theorem}</h3>
        <Badge variant={status.variant}>{status.label}</Badge>
      </div>
      {proof.claim && <p className="m-0 text-sm">“{proof.claim}”</p>}
      <CodeBlock code={proof.statement} filename="Statement" language="text" maxHeight="14rem" />
      {proof.proof && (
        <CodeBlock code={proof.proof} filename="Proof" language="text" maxHeight="14rem" />
      )}
      {proof.status === 'verified' && (
        <p className="m-0 text-xs text-muted-foreground">
          Checked by the kernel of Lean {proof.leanVersion} with Mathlib {proof.mathlibVersion}.{' '}
          {proof.axioms.length > 0
            ? `It rests on Lean's axioms ${proof.axioms.join(', ')}.`
            : 'It rests on no axioms.'}
        </p>
      )}
      {proof.reason && <p className="m-0 text-sm">{proof.reason}</p>}
      {status.note && <p className="m-0 text-xs text-muted-foreground">{status.note}</p>}
      {proof.attempts > 0 && (
        <Button size="sm" variant="ghost-muted" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'} attempts ({proof.attempts})
        </Button>
      )}
      {open && <Attempts proofId={proof.id} />}
    </article>
  )
}

/** Theorems and their machine-checked proofs: start one, approve its statement, read the result. */
export function Proofs({ dockerReady }: { dockerReady: boolean }) {
  const [starting, setStarting] = useState(false)
  const proofs = useFeatureCall<ProofSummary[]>(
    'experiments',
    'proofs.list',
    {},
    { topics: ['proofs'] },
  )
  return (
    <section className="space-y-3" aria-label="Proofs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold">Proofs</h2>
        {!starting && (
          <Button disabled={!dockerReady} onClick={() => setStarting(true)}>
            Prove a theorem
          </Button>
        )}
      </div>
      <p className="m-0 text-sm text-muted-foreground">
        The prover writes a proof in Lean, and Lean’s kernel checks it. No model decides whether a
        proof is right. The first proof downloads or builds the Lean image, which takes about 15 GB
        of disk and up to half an hour.
      </p>
      {starting && <StartProof close={() => setStarting(false)} />}
      <PendingStatements />
      {proofs.error && <Alert variant="error">{proofs.error}</Alert>}
      {proofs.data?.length === 0 && (
        <p className="m-0 text-sm text-muted-foreground">No proofs yet.</p>
      )}
      {proofs.data?.map((p) => (
        <ProofCard key={p.id} proof={p} />
      ))}
    </section>
  )
}
