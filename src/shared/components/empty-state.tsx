import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { EmptyIllustration, type IllustrationName } from '@/shared/components/empty-illustrations'
import { cn } from '@/shared/lib/utils'

export interface EmptyStateProps {
  illustration?: IllustrationName
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  onClearFilters?: () => void
  secondaryActions?: ReactNode
  compact?: boolean
}

export function EmptyState({
  illustration,
  title,
  description,
  action,
  onClearFilters,
  secondaryActions,
  compact = false,
}: EmptyStateProps) {
  const { t } = useTranslation()
  const Heading = compact ? 'h2' : 'h1'

  return (
    <div
      className={cn(
        'motion-enter flex min-w-0 flex-col items-center justify-center px-4 py-6 text-center wrap-anywhere',
        !compact && 'min-h-full flex-1',
        // Balance the space above the illustration with the secondary action area below.
        secondaryActions && 'before:grow before:basis-0'
      )}
    >
      {illustration && <EmptyIllustration name={illustration} compact={compact} />}
      <Heading className={cn('max-w-md font-semibold tracking-tight text-balance', compact ? 'text-sm' : 'text-xl')}>
        {title}
      </Heading>
      {description && (
        <p
          className={cn(
            'w-full max-w-md text-muted-foreground',
            compact ? 'mt-1 text-xs' : 'mt-2 text-sm',
            'leading-relaxed'
          )}
        >
          {description}
        </p>
      )}
      {(action || onClearFilters) && (
        <div className={cn('flex max-w-full flex-wrap justify-center gap-2', compact ? 'mt-4' : 'mt-5')}>
          {action}
          {onClearFilters && (
            <Button type="button" variant="outline" size="sm" onClick={onClearFilters}>
              {t('ui.filter.clear')}
            </Button>
          )}
        </div>
      )}
      {secondaryActions && (
        <div className="w-full grow basis-0">
          <div className="flex flex-wrap justify-center gap-1 pt-3 text-muted-foreground">{secondaryActions}</div>
        </div>
      )}
    </div>
  )
}
