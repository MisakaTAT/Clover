import type { ComponentType, ReactNode } from 'react'
import { ArrowLeft, type LucideProps } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'

interface EntityHeroProps {
  backLabel?: string
  onBack?: () => void
  icon?: ComponentType<LucideProps>
  title: ReactNode
  subtitle?: ReactNode
  status?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  tabs?: ReactNode
}

export function EntityHero({
  backLabel,
  onBack,
  icon: Icon,
  title,
  subtitle,
  status,
  meta,
  actions,
  tabs,
}: EntityHeroProps) {
  const { t } = useTranslation()
  const hasTabs = tabs != null && tabs !== false
  const metaIndent = onBack && Icon ? 'pl-22' : Icon ? 'pl-13' : undefined

  return (
    <header className={cn('shrink-0 border-b border-border bg-card px-4 pt-3.5', hasTabs ? 'pb-0' : 'pb-3.5')}>
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {onBack && (
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              aria-label={backLabel ?? t('ui.common.back')}
              className="text-muted-foreground hover:text-foreground"
              onClick={onBack}
            >
              <ArrowLeft aria-hidden />
            </Button>
          )}
          {Icon ? (
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-primary/10 text-primary">
              <Icon className="size-5" aria-hidden />
            </div>
          ) : null}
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
        </div>
        {actions != null ? (
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{actions}</div>
        ) : null}
      </div>
      {meta != null ? (
        <div className={cn('mt-1.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground', metaIndent)}>
          {meta}
        </div>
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
