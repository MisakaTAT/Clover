import type { ComponentType, ReactNode } from 'react'
import type { LucideProps } from 'lucide-react'
import { cn } from '@/shared/lib/utils'

const iconTones = {
  default: 'bg-muted text-muted-foreground',
  primary: 'bg-primary/10 text-primary',
  success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warning: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  danger: 'bg-destructive/10 text-destructive',
  info: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
}

interface StatCardProps {
  label: ReactNode
  value: ReactNode
  sublabel?: ReactNode
  icon?: ComponentType<LucideProps>
  tone?: keyof typeof iconTones
  onClick?: () => void
  className?: string
  footer?: ReactNode
}

export function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone = 'default',
  onClick,
  className,
  footer,
}: StatCardProps) {
  const classes = cn(
    'flex min-w-0 flex-col rounded-xl border border-border bg-card p-4 text-left text-card-foreground',
    onClick &&
      'cursor-pointer transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    className
  )
  const content = (
    <>
      <span className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{label}</span>
          <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
        </span>
        {Icon ? (
          <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', iconTones[tone])}>
            <Icon className="size-4" aria-hidden />
          </span>
        ) : null}
      </span>
      {sublabel != null ? <span className="mt-1 text-xs text-muted-foreground">{sublabel}</span> : null}
      {footer != null ? <span className="mt-auto pt-3">{footer}</span> : null}
    </>
  )
  return onClick ? (
    <button type="button" className={classes} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={classes}>{content}</div>
  )
}
