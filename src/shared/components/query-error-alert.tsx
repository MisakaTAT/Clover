import { useTranslation } from 'react-i18next'
import { getErrorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'

type QueryErrorAlertProps = ({ error: unknown } | { message: string }) & {
  label?: string
  busy?: boolean
  onRetry?: () => void
  compact?: boolean
  className?: string
}

export function QueryErrorAlert({ label, busy, onRetry, compact, className, ...source }: QueryErrorAlertProps) {
  const { t } = useTranslation()
  return (
    <div
      role="alert"
      className={cn(
        'flex items-center gap-2',
        compact ? 'text-xs' : 'min-h-32 flex-col justify-center text-sm',
        className
      )}
    >
      <p className="wrap-anywhere text-destructive">
        {label && <strong>{label} </strong>}
        {'message' in source ? source.message : getErrorMessage(source.error)}
      </p>
      {onRetry && (
        <Button type="button" size={compact ? 'xs' : 'sm'} variant="outline" disabled={busy} onClick={onRetry}>
          {t('ui.common.retry')}
        </Button>
      )}
    </div>
  )
}
