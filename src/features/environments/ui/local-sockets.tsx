import { LoadingState } from '@/shared/components/loading-state'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { Badge } from '@/shared/ui/badge'
import { getErrorMessage } from '@/shared/lib/errors'
import { useDetectLocalSockets } from '@/features/environments/api/use-environments'

export function LocalSockets({ value, onSelect }: { value: string; onSelect: (path: string) => void }) {
  const { t } = useTranslation()
  const { data, error, refetch, isFetching } = useDetectLocalSockets()
  const sockets = data?.filter((socket) => !/^(tcp|https?):\/\//.test(socket.path))
  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex items-center justify-between font-medium">
        {t('ui.env.detect')}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title={t('ui.common.refresh')}
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          <RefreshCw className={isFetching ? 'animate-spin' : ''} />
        </Button>
      </div>
      {error ? (
        <p className="text-destructive">{getErrorMessage(error)}</p>
      ) : !sockets?.length && isFetching ? (
        <LoadingState compact className="min-h-10" />
      ) : !sockets?.length ? (
        <p className="text-muted-foreground">{t('ui.env.noSockets')}</p>
      ) : (
        sockets.map((socket) => (
          <button
            type="button"
            key={socket.path}
            aria-pressed={value === socket.path}
            onClick={() => onSelect(socket.path)}
            className="flex w-full items-center gap-2 rounded-lg border p-2 text-left hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary/5 motion-safe:transition-colors"
          >
            <span className="min-w-0 flex-1">
              <span className="font-medium">
                {socket.label === 'System Default' ? t('ui.common.default') : socket.label}
              </span>
              <code className="block truncate text-[11px] text-muted-foreground" title={socket.path}>
                {socket.path}
              </code>
            </span>
            <Badge
              variant="outline"
              className={socket.accessible ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}
            >
              {socket.accessible ? t('ui.env.accessible') : socket.exists ? t('ui.env.denied') : t('ui.env.missing')}
            </Badge>
          </button>
        ))
      )}
    </div>
  )
}
