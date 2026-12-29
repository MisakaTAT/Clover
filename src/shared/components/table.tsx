import type { ComponentProps } from 'react'
import { cn } from '@/shared/lib/utils'
import * as Primitive from '@/shared/ui/table'

export { TableHeader } from '@/shared/ui/table'

export function TableText({ value, title = value, className }: { value: string; title?: string; className?: string }) {
  return (
    <span className={cn('block truncate', className)} title={title}>
      {value}
    </span>
  )
}

export function Table({
  containerClassName,
  containerRef,
  className,
  ...props
}: ComponentProps<typeof Primitive.Table> & {
  containerClassName?: string
  containerRef?: ComponentProps<'div'>['ref']
}) {
  const tableClassName = cn('text-xs', className)
  if (!containerClassName) return <Primitive.Table className={tableClassName} {...props} />

  // Keep a single scroll container for sticky headers and columns.
  return (
    <div
      data-table-viewport=""
      ref={containerRef}
      className={cn('relative w-full overflow-auto [&>[data-slot=table-container]]:contents', containerClassName)}
    >
      <Primitive.Table className={tableClassName} {...props} />
    </div>
  )
}

export function TableBody({ className, ...props }: ComponentProps<typeof Primitive.TableBody>) {
  return <Primitive.TableBody className={cn('bg-card', className)} {...props} />
}

export function TableRow({ className, ...props }: ComponentProps<typeof Primitive.TableRow>) {
  return (
    <Primitive.TableRow
      className={cn(
        'bg-inherit hover:bg-[color-mix(in_oklab,var(--muted),var(--card))] has-aria-expanded:bg-[color-mix(in_oklab,var(--muted)_45%,var(--card))]',
        className
      )}
      {...props}
    />
  )
}

export function TableHead({
  className,
  pinned,
  ...props
}: ComponentProps<typeof Primitive.TableHead> & { pinned?: boolean }) {
  return (
    <Primitive.TableHead
      scope="col"
      className={cn(
        'h-9 text-muted-foreground',
        pinned && 'sticky right-0 z-10 bg-surface-subtle text-center',
        className
      )}
      {...props}
    />
  )
}

export function TableCell({
  className,
  pinned,
  ...props
}: ComponentProps<typeof Primitive.TableCell> & { pinned?: boolean }) {
  return <Primitive.TableCell className={cn(pinned && 'sticky right-0 bg-inherit text-center', className)} {...props} />
}
