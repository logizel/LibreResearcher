import type { ApprovalViewProps } from '@libre/contracts'
import { Button, cn, ValuePill } from '@libre/ui'
import { useState } from 'react'

const SEND_LABEL = {
  research: 'More research',
  experiment: 'New experiment',
  drafting: 'Redraft',
} as const

interface Point {
  id: string
  reviewer: string
  text: string
  sendTo: keyof typeof SEND_LABEL
}

/** What `writing.review` sends with its `generic` approval (key `act`). */
export function readPointsPayload(payload: unknown): { suggested: string[]; points: Point[] } {
  const p = (payload ?? {}) as { pointIds?: unknown; points?: unknown }
  const points = Array.isArray(p.points)
    ? p.points.flatMap((x): Point[] => {
        const q = x as Partial<Point>
        if (typeof q?.id !== 'string' || typeof q.text !== 'string') return []
        return [
          {
            id: q.id,
            text: q.text,
            reviewer: typeof q.reviewer === 'string' ? q.reviewer : 'Reviewer',
            sendTo: q.sendTo && q.sendTo in SEND_LABEL ? q.sendTo : 'drafting',
          },
        ]
      })
    : []
  const suggested = Array.isArray(p.pointIds)
    ? p.pointIds.filter((x): x is string => typeof x === 'string')
    : []
  return { suggested, points }
}

/**
 * The reviewers' points as a checklist, the area chair's picks ticked. Each ticked point goes to
 * the agent that can fix it: more research, a new experiment, or a redraft.
 */
export function ActOnPoints({ approval, onRespond }: ApprovalViewProps) {
  const { suggested, points } = readPointsPayload(approval.payload)
  const [picked, setPicked] = useState(() => new Set(suggested))
  if (approval.key !== 'act' || points.length === 0) return null

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="wr-act-on flex flex-col gap-2.5">
      <p className="m-0 text-sm">
        The reviewers raised {points.length} {points.length === 1 ? 'point' : 'points'}. The area
        chair suggests the ticked ones. Each goes to the agent that can fix it.
      </p>
      <ul aria-label="Review points" className="m-0 flex list-none flex-col gap-1 p-0">
        {points.map((p) => (
          <li key={p.id}>
            <label
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-lg border px-2.5 py-2 text-sm transition-colors',
                picked.has(p.id)
                  ? 'border-primary/40 bg-primary/5'
                  : 'border-border bg-card hover:bg-accent/50',
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={picked.has(p.id)}
                onChange={() => toggle(p.id)}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="leading-relaxed">{p.text}</span>
                <span className="text-2xs text-muted-foreground">
                  {p.reviewer}
                  <ValuePill>{SEND_LABEL[p.sendTo]}</ValuePill>
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={picked.size === 0}
          onClick={() => onRespond({ decision: 'approved', value: { pointIds: [...picked] } })}
        >
          Act on {picked.size} {picked.size === 1 ? 'point' : 'points'}
        </Button>
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() => onRespond({ decision: 'rejected', reason: 'None chosen' })}
        >
          Act on none
        </Button>
      </div>
    </div>
  )
}

const CHECK_LABEL: Record<string, string> = {
  claim: 'Claims supported',
  prose: 'Statements have a source',
  doi: 'DOIs real and matching',
  similarity: 'No copied text',
  venue: 'Venue rules',
}

interface SignOffPayload {
  title?: string
  formats?: string[]
  statement?: string
  /** What the researcher must still do by hand, such as using the venue's own template. */
  note?: string
  checks?: { check: string; ok: boolean; detail?: string }[]
}

/** `submission`: the final checks, the statement to tick, and the sign-off that starts the export. */
export function SignOff({ approval, onRespond }: ApprovalViewProps) {
  const p = (approval.payload ?? {}) as SignOffPayload
  const [agreed, setAgreed] = useState(false)
  const checks = Array.isArray(p.checks) ? p.checks : []

  return (
    <div className="wr-sign-off flex flex-col gap-2.5">
      <p className="m-0 text-sm font-medium">{p.title ?? 'Sign off the submission'}</p>
      {checks.length > 0 && (
        <ul aria-label="Final checks" className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2">
          {checks.map((c) => (
            <li
              key={c.check}
              className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs"
            >
              <span
                className={cn(
                  'flex size-4 shrink-0 items-center justify-center rounded-full text-white',
                  c.ok ? 'bg-success' : 'bg-destructive',
                )}
              >
                <span aria-hidden className="text-3xs font-bold leading-none">
                  {c.ok ? '✓' : '✕'}
                </span>
              </span>
              <span className="font-medium">{CHECK_LABEL[c.check] ?? c.check}</span>
              <span className="sr-only">{c.ok ? 'passed' : 'failed'}</span>
            </li>
          ))}
        </ul>
      )}
      {Array.isArray(p.formats) && p.formats.length > 0 && (
        <p className="m-0 text-xs text-muted-foreground">
          Formats: {p.formats.map((f) => f.toUpperCase()).join(', ')}
        </p>
      )}
      {p.note && <p className="m-0 text-xs text-warning-text">{p.note}</p>}
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        <span>{p.statement}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={!agreed}
          onClick={() => onRespond({ decision: 'approved' })}
        >
          Sign off and export
        </Button>
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() => onRespond({ decision: 'rejected', reason: 'Not now' })}
        >
          Not now
        </Button>
      </div>
    </div>
  )
}
