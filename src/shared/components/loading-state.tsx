import { useTranslation } from 'react-i18next'
import { cn } from '@/shared/lib/utils'
import { Spinner } from '@/shared/ui/spinner'

interface LoadingStateProps {
  className?: string
  compact?: boolean
  label?: string
}

export function LoadingState({ className, compact, label }: LoadingStateProps) {
  const { t } = useTranslation()
  return (
    <span
      data-slot="loading-state"
      className={cn(
        'grid size-full flex-1 place-items-center text-muted-foreground',
        !compact && 'min-h-32',
        className
      )}
    >
      <Spinner className={compact ? 'size-4' : 'size-6'} aria-label={label ?? t('ui.common.loading')} />
    </span>
  )
}
