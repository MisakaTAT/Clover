import type { ReactNode } from 'react'
import { CircleAlert, type LucideIcon } from 'lucide-react'
import { ErrorDetails } from '@/shared/components/error-details'
import { cn } from '@/shared/lib/utils'

const toneClasses = {
  danger: 'bg-destructive/10 text-destructive',
  warning: 'bg-warning/10 text-warning-foreground',
} as const

export interface ErrorStateProps {
  icon?: LucideIcon
  tone?: keyof typeof toneClasses
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  meta?: ReactNode
  detail?: string | null
  className?: string
  contentClassName?: string
}

export function ErrorState({
  icon: Icon = CircleAlert,
  tone = 'danger',
  title,
  description,
  actions,
  meta,
  detail,
  className,
  contentClassName,
}: ErrorStateProps) {
  return (
    <div className={cn('flex flex-1 flex-col items-center overflow-auto px-6 py-10', className)}>
      <div className="min-h-4 w-full flex-1" aria-hidden />
      <div className={cn('flex w-full max-w-lg shrink-0 flex-col items-center text-center', contentClassName)}>
        <div role="alert" className="flex flex-col items-center gap-3.5 text-center">
          <div className={cn('flex size-14 items-center justify-center rounded-2xl', toneClasses[tone])}>
            <Icon className="size-7" aria-hidden />
          </div>
          <div className="space-y-2">
            <h2 className="text-base font-semibold tracking-tight text-balance text-foreground sm:text-lg">{title}</h2>
            {description ? (
              <p className="mx-auto max-w-md text-sm leading-relaxed text-pretty text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {actions ? <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">{actions}</div> : null}
        {meta}
      </div>
      <div className="min-h-4 w-full max-w-lg flex-1 pt-4">
        {detail ? (
          <div className="pb-4">
            <ErrorDetails key={detail} detail={detail} />
          </div>
        ) : null}
      </div>
    </div>
  )
}
