import { DropdownMenu as M } from 'radix-ui'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from './cn'

// Styled after Orca's dropdown menu (MIT, see THIRD_PARTY_NOTICES.md).
export const DropdownMenu = M.Root
export const DropdownMenuTrigger = M.Trigger
export const DropdownMenuGroup = M.Group

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...rest
}: ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        sideOffset={sideOffset}
        className={cn(
          'z-[70] min-w-[11rem] animate-lr-pop-in overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-floating',
          className,
        )}
        {...rest}
      />
    </M.Portal>
  )
}

export function DropdownMenuItem({
  className,
  variant,
  ...rest
}: ComponentProps<typeof M.Item> & { variant?: 'destructive' }) {
  return (
    <M.Item
      data-variant={variant}
      className={cn(
        "relative flex cursor-default select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:opacity-50 data-[variant=destructive]:text-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
        className,
      )}
      {...rest}
    />
  )
}

export function DropdownMenuLabel({ className, ...rest }: ComponentProps<typeof M.Label>) {
  return (
    <M.Label
      className={cn('px-2 py-1 text-xs font-medium text-muted-foreground', className)}
      {...rest}
    />
  )
}

export function DropdownMenuSeparator({ className, ...rest }: ComponentProps<typeof M.Separator>) {
  return <M.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} {...rest} />
}

/** A key hint at the right end of a menu item. */
export function DropdownMenuShortcut({ children }: { children: ReactNode }) {
  return <span className="ml-auto text-xs tracking-wide text-muted-foreground">{children}</span>
}
