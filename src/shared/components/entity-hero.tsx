import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

interface EntityHeroProps {
  title: ReactNode
  subtitle?: ReactNode
  status?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  tabs?: ReactNode
}

export function EntityHero({ title, subtitle, status, meta, actions, tabs }: EntityHeroProps) {
  const hasTabs = tabs != null && tabs !== false

  return (
    <header className={cn('shrink-0 border-b border-border bg-card px-4 pt-3.5', hasTabs ? 'pb-0' : 'pb-3.5')}>
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              className="truncate text-lg font-semibold tracking-tight text-foreground"
              title={typeof title === 'string' ? title : undefined}
            >
              {title}
            </h1>
            {status}
          </div>
          {subtitle != null ? (
            <div
              className="mt-0.5 truncate text-xs text-muted-foreground"
              title={typeof subtitle === 'string' ? subtitle : undefined}
            >
              {subtitle}
            </div>
          ) : null}
        </div>
        {actions != null ? (
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{actions}</div>
        ) : null}
      </div>
      {meta != null ? (
        <div className="mt-1.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">{meta}</div>
      ) : null}
      {hasTabs ? (
        <div
          className={cn(
            meta != null ? 'mt-1.5' : 'mt-2',
            'flex overflow-x-auto [&_[role=tab][data-active]]:text-primary'
          )}
        >
          {tabs}
        </div>
      ) : null}
    </header>
  )
}
