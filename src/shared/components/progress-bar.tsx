import { cn } from '@/shared/lib/utils'

interface ProgressBarProps {
  'aria-label'?: string
  value: number
  className?: string
  indicatorClassName?: string
}

export function ProgressBar({ value, className, indicatorClassName, ...props }: ProgressBarProps) {
  return (
    <span
      {...props}
      role="progressbar"
      aria-valuenow={value}
      className={cn('block h-1.5 overflow-hidden rounded-full bg-foreground/10 dark:bg-foreground/12', className)}
    >
      <span
        className={cn('block h-full rounded-full bg-primary motion-safe:transition-[width]', indicatorClassName)}
        style={{ width: value + '%' }}
      />
    </span>
  )
}
