import type { ApprovalViewProps, GapId } from '@libre/contracts'
import {
  Button,
  RecommendationCard,
  type RecommendationOption,
  signalOf,
  useFeatureCall,
  ValuePill,
} from '@libre/ui'
import type { IdeasOverview } from '../types'

const KIND_LABEL = {
  empty_cell: 'Empty cell',
  contradiction: 'Contradiction',
  unexplored_future_work: 'Future work nobody did',
} as const

const ROLE_LABEL = { advocate: 'For', skeptic: 'Against', novelty: 'Novelty' } as const

interface PayloadGap {
  id: GapId
  kind: keyof typeof KIND_LABEL
  description: string
  score: number | null
}

/** What `ideas.debate` sends with `chosen_gap`: the best gap and all of them. */
export function readGapPayload(payload: unknown): { gapId: string | null; gaps: PayloadGap[] } {
  const p = (payload ?? {}) as { gapId?: unknown; gaps?: unknown }
  const gaps = Array.isArray(p.gaps)
    ? p.gaps.flatMap((g): PayloadGap[] => {
        const x = g as Partial<PayloadGap>
        if (typeof x?.id !== 'string' || typeof x.description !== 'string') return []
        return [
          {
            id: x.id as GapId,
            kind: x.kind && x.kind in KIND_LABEL ? x.kind : 'empty_cell',
            description: x.description,
            score: typeof x.score === 'number' ? x.score : null,
          },
        ]
      })
    : []
  return { gapId: typeof p.gapId === 'string' ? p.gapId : null, gaps }
}

/**
 * `chosen_gap` in the Assistant: the debated gaps as a recommendation, the agent's pick first, with
 * the debate's first argument for, against and on novelty. Peer-review scores are out of 5.
 */
export function ChooseGap({ approval, onRespond, open }: ApprovalViewProps) {
  const { gapId, gaps } = readGapPayload(approval.payload)
  const overview = useFeatureCall<IdeasOverview>('ideas', 'overview', undefined, {
    topics: ['gaps'],
  })
  const debates = new Map((overview.data?.debates ?? []).map((d) => [d.map.gapId, d]))

  if (gaps.length === 0) return null
  const options: RecommendationOption[] = gaps.map((g) => {
    const debate = debates.get(g.id)
    const first = (role: keyof typeof ROLE_LABEL) =>
      debate?.map.arguments.find((a) => a.role === role)?.claim
    const lines = (Object.keys(ROLE_LABEL) as (keyof typeof ROLE_LABEL)[]).flatMap((role) => {
      const claim = first(role)
      return claim ? [{ role, claim }] : []
    })
    return {
      key: g.id,
      short: g.description,
      signal: signalOf(g.score === null ? null : g.score / 5),
      label: g.score === null ? 'Not scored' : `Score ${g.score.toFixed(1)} of 5`,
      body: (
        <>
          <ValuePill className="ml-0">{KIND_LABEL[g.kind]}</ValuePill> {g.description}
        </>
      ),
      detail:
        lines.length > 0 ? (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {lines.map((l) => (
              <li key={l.role} className="flex gap-2 text-xs leading-relaxed">
                <span className="w-14 shrink-0 font-medium text-muted-foreground">
                  {ROLE_LABEL[l.role]}
                </span>
                <span className="line-clamp-2 text-foreground/90">{l.claim}</span>
              </li>
            ))}
          </ul>
        ) : undefined,
    }
  })
  const initial = Math.max(
    0,
    gaps.findIndex((g) => g.id === gapId),
  )

  return (
    <RecommendationCard
      title={`Work on this gap? The debate ranks it first of ${gaps.length}.`}
      options={options}
      initial={initial}
      acceptLabel="Choose this gap"
      acceptedLabel="Chosen"
      onAccept={(o) => onRespond({ decision: 'approved', value: { gapId: o.key } })}
      footer={
        <>
          {open && (
            <Button size="sm" variant="ghost-muted" onClick={() => open('/ideas')}>
              All arguments
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() => onRespond({ decision: 'rejected', reason: 'None of these gaps' })}
          >
            None of these
          </Button>
        </>
      }
    />
  )
}
