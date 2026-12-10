import { Icon, PageHeader, StatTile, useFeatureCall } from '@libre/ui'
import type { ComponentType, SVGProps } from 'react'
import { Link } from 'react-router'
import type { LiteratureOverview } from '../types'

const n = (value: number | undefined) => (value === undefined ? '–' : value.toLocaleString())

/** Landing page for the literature area: where the review stands, and the four screens. */
export function Home() {
  const { data } = useFeatureCall<LiteratureOverview>('literature', 'overview', undefined, {
    topics: ['papers', 'screening', 'evidence', 'chat'],
  })
  const next = nextStep(data)

  return (
    <section className="lit-home flex flex-col gap-8">
      <PageHeader
        title="Literature"
        description="Search, screen and read the papers of your review. Every claim later in the paper traces back to a passage here."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Papers found" value={n(data?.papers)} hint="from every search" />
        <StatTile
          label="Waiting for a decision"
          value={n(data?.undecided)}
          tone={data && data.undecided > 0 ? 'warning' : 'default'}
          hint={data ? `${n(data.excluded)} excluded` : undefined}
        />
        <StatTile
          label="Included"
          value={n(data?.included)}
          tone="success"
          hint={data ? `${n(data.includedWithText)} with text to cite` : undefined}
        />
        <StatTile
          label="Evidence confirmed"
          value={n(data?.evidence.confirmed)}
          hint={
            data
              ? data.evidence.suggested > 0
                ? `${n(data.evidence.suggested)} suggestions to review`
                : `${n(data.evidence.papers)} papers covered`
              : undefined
          }
        />
      </div>

      {next && (
        <Link
          to={next.to}
          className="group flex items-center gap-4 rounded-xl border border-primary/30 bg-primary/5 px-5 py-4 transition-colors hover:border-primary/60"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Icon.ArrowRight className="size-4" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-2xs font-semibold uppercase tracking-[0.08em] text-primary">
              Next step
            </span>
            <span className="text-sm font-medium">{next.title}</span>
            <span className="text-sm text-muted-foreground">{next.detail}</span>
          </span>
        </Link>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <ScreenCard
          to="/literature/papers"
          label="Papers"
          icon={Icon.FileText}
          description="Every paper the searches found, its PDF and your decision."
          status={data ? `${n(data.papers)} papers · ${n(data.withPdf)} PDFs read` : undefined}
        />
        <ScreenCard
          to="/literature/screening"
          label="Screening"
          icon={Icon.ListChecks}
          description="The agent suggests include or exclude with a reason. You decide."
          status={data ? `${n(data.undecided)} undecided` : undefined}
        />
        <ScreenCard
          to="/literature/evidence"
          label="Evidence"
          icon={Icon.Table2}
          description="Method, dataset, metric and result per paper, each linked to its passage."
          status={
            data
              ? `${n(data.evidence.confirmed)} confirmed · ${n(data.evidence.suggested)} to review`
              : undefined
          }
        />
        <ScreenCard
          to="/literature/chat"
          label="Ask the library"
          icon={Icon.MessagesSquare}
          description="Questions answered only from your papers, with the passages they cite."
          status={data ? `${n(Math.ceil(data.chatMessages / 2))} questions asked` : undefined}
        />
      </div>
    </section>
  )
}

/** The one thing worth doing now in this area. */
function nextStep(
  data: LiteratureOverview | undefined,
): { to: string; title: string; detail: string } | null {
  if (!data) return null
  if (data.papers === 0) {
    return {
      to: '/literature/papers',
      title: 'Find papers',
      detail: 'Plan a search for your topic. The research agents then search the paper sources.',
    }
  }
  if (data.included === 0 && data.undecided === 0) {
    return {
      to: '/literature/papers',
      title: 'Search again',
      detail: 'Every paper so far was excluded. Plan a new search with other terms.',
    }
  }
  if (data.included === 0) {
    return {
      to: '/literature/screening',
      title: 'Screen your papers',
      detail: `${n(data.undecided)} papers wait for an include or exclude decision.`,
    }
  }
  if (data.evidence.papers < data.included) {
    return {
      to: '/literature/evidence',
      title: 'Extract evidence',
      detail: `${n(data.included - data.evidence.papers)} included papers have no evidence yet.`,
    }
  }
  if (data.evidence.suggested > 0) {
    return {
      to: '/literature/evidence',
      title: 'Confirm the evidence table',
      detail: `${n(data.evidence.suggested)} suggested cells wait for you. Ideas reads only confirmed cells.`,
    }
  }
  return null
}

function ScreenCard({
  to,
  label,
  description,
  icon: IconComponent,
  status,
}: {
  to: string
  label: string
  description: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  status?: string
}) {
  return (
    <Link
      to={to}
      aria-label={label}
      className="group flex gap-4 rounded-xl border border-border bg-card p-5 transition-[border-color,background-color] hover:border-foreground/20 hover:bg-muted/30"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground">
        <IconComponent className="size-[18px]" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-2 font-medium text-foreground">
          {label}
          <Icon.ArrowUpRight
            className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
            aria-hidden
          />
        </span>
        <span className="text-sm leading-relaxed text-muted-foreground">{description}</span>
        {status && (
          <span className="mt-1 text-xs tabular-nums text-muted-foreground">{status}</span>
        )}
      </span>
    </Link>
  )
}
