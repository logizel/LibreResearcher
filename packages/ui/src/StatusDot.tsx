import { cn } from './cn'

export type Status = 'idle' | 'running' | 'attention' | 'done' | 'failed'

const label: Record<Status, string> = {
  idle: 'Idle',
  running: 'Working',
  attention: 'Needs you',
  done: 'Done',
  failed: 'Failed',
}

/**
 * A small dot for an agent's state, as Orca marks its bots: a ring that spins while working,
 * amber when it waits for you, green when done and red when it failed.
 */
export function StatusDot({ status, className }: { status: Status; className?: string }) {
  if (status === 'running') {
    return (
      <span
        role="img"
        aria-label={label[status]}
        className={cn(
          'inline-block size-2.5 shrink-0 animate-lr-spin-slow rounded-full border-[1.5px] border-warning border-t-transparent',
          className,
        )}
      />
    )
  }
  return (
    <span
      role="img"
      aria-label={label[status]}
      className={cn(
        'inline-block size-2 shrink-0 rounded-full',
        status === 'idle' && 'border border-sidebar-muted/60',
        status === 'attention' && 'bg-warning shadow-[0_0_0_3px] shadow-warning/20',
        status === 'done' && 'bg-success',
        status === 'failed' && 'bg-destructive',
        className,
      )}
    />
  )
}
