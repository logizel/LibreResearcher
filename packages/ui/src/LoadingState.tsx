import { type ReactNode, useEffect, useState } from 'react'
import { cn } from './cn'

// A pixel-grid loader for long work, with a shimmering label and a live timer. Adapted from
// Beautiful UI's Loading State (https://www.beautifului.dev/, MIT; see THIRD_PARTY_NOTICES.md),
// rewritten with this package's tokens.
//
//   drive  square cells; a chevron wave drives to the right. The 650 ms cycle is shorter than
//          the sweep, so two waves are always moving.
//   dots   the same wave with round cells.
//   orbit  one bright cell laps the edge of the grid.
//
// With reduced motion the grid stands still at its dim state; the timer still ticks.

export type LoaderVariant = 'drive' | 'dots' | 'orbit'

/** Delay of each of the 9 cells, in ms. The chevron is two columns of delay per row step. */
const chevron = Array.from({ length: 9 }, (_, i) => {
  const r = Math.floor(i / 3)
  const c = i % 3
  return (c + Math.abs(r - 1)) * 90
})

/** The edge cells in clockwise order; the middle cell stays dark. */
const ORBIT_ORDER = [0, 1, 2, 5, 8, 7, 6, 3]
const orbit = Array.from({ length: 9 }, (_, i) => {
  const k = ORBIT_ORDER.indexOf(i)
  return k === -1 ? null : k * 110
})

const PATTERNS: Record<LoaderVariant, { delays: (number | null)[]; dur: number; round: boolean }> =
  {
    drive: { delays: chevron, dur: 650, round: false },
    dots: { delays: chevron, dur: 650, round: true },
    orbit: { delays: orbit, dur: 950, round: false },
  }

/** The 3×3 grid on its own, for places too small for a label, such as a task row's icon. */
export function PixelLoader({
  variant = 'drive',
  className,
  label,
}: {
  variant?: LoaderVariant
  className?: string
  /** For screen readers. Without it the loader is decoration. */
  label?: string
}) {
  const { delays, dur, round } = PATTERNS[variant]
  const grid = (
    <span
      aria-hidden
      className={cn('grid shrink-0 grid-cols-[repeat(3,4px)] gap-[1.5px]', className)}
    >
      {delays.map((delay, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed grid of 9 cells
          key={i}
          className={cn('lr-pixel size-1 bg-foreground', round ? 'rounded-full' : 'rounded-[1px]')}
          style={{
            opacity: delay === null ? 0.07 : 0.15,
            animation:
              delay === null ? 'none' : `lr-pixel-on ${dur}ms ease-in-out ${delay}ms infinite`,
          }}
        />
      ))}
    </span>
  )
  if (!label) return grid
  return (
    <span role="img" aria-label={label} className="inline-flex">
      {grid}
    </span>
  )
}

/** "4.2s" under a minute, then "17m 59.1s". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, ms) / 1000
  if (total < 60) return `${total.toFixed(1)}s`
  return `${Math.floor(total / 60)}m ${(total % 60).toFixed(1)}s`
}

/** Time since `since` (or since the first render), updated every 100 ms. */
function useElapsed(since?: number): string {
  const [start] = useState(() => since ?? Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(t)
  }, [])
  return formatElapsed(now - (since ?? start))
}

/**
 * Work in progress: the pixel loader, a shimmering label and how long it has been running.
 *
 * ```tsx
 * <LoadingState label="Loading papers" />
 * <LoadingState label="Searching 8 sources" since={job.createdAt} variant="orbit" />
 * ```
 */
export function LoadingState({
  label = 'Loading',
  variant = 'drive',
  since,
  timer = true,
  className,
  children,
}: {
  label?: string
  variant?: LoaderVariant
  /** When the work started, in ms since 1970. Defaults to when this first rendered. */
  since?: number
  /** Show the elapsed time. Off for loads that are usually instant. */
  timer?: boolean
  className?: string
  /** Shown under the line, such as the current step. */
  children?: ReactNode
}) {
  return (
    // data-lr-loading lets tests wait until no screen is still loading.
    <div role="status" data-lr-loading="" className={cn('flex w-fit flex-col gap-1', className)}>
      <div className="flex items-center gap-2.5">
        <PixelLoader variant={variant} />
        <span
          className="animate-lr-shimmer bg-clip-text text-[13px] font-medium text-transparent"
          style={{
            backgroundImage:
              'linear-gradient(90deg, var(--muted-foreground) 35%, var(--foreground) 50%, var(--muted-foreground) 65%)',
            backgroundSize: '200% 100%',
          }}
        >
          {label}
        </span>
        {timer && <Elapsed since={since} />}
      </div>
      {children && <div className="pl-[22px] text-xs text-muted-foreground">{children}</div>}
    </div>
  )
}

function Elapsed({ since }: { since?: number }) {
  const text = useElapsed(since)
  return (
    <span className="font-mono text-xs tabular-nums text-muted-foreground" aria-hidden>
      {text}
    </span>
  )
}
