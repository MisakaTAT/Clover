import { useTranslation } from 'react-i18next'
import { Check, RefreshCw } from 'lucide-react'
import { useDetectLocalSockets } from '@/features/environments/api/use-environments'
import { LoadingState } from '@/shared/components/loading-state'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'

export function LocalSockets({ value, onSelect }: { value: string; onSelect: (path: string) => void }) {
  const { t } = useTranslation()
  const { data, error, refetch, isFetching } = useDetectLocalSockets()
  const sockets = data?.filter((socket) => !/^(tcp|https?):\/\//.test(socket.path))
  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex items-center justify-between text-compact font-medium">
        {t('ui.environmentDialog.detected')}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          title={t('ui.env.detect')}
          aria-label={t('ui.env.detect')}
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          <RefreshCw className={isFetching ? 'animate-spin' : ''} />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-destructive">
          {getErrorMessage(error)}
        </p>
      ) : !sockets?.length && isFetching ? (
        <LoadingState compact className="min-h-10" />
      ) : !sockets?.length ? (
        <p className="text-muted-foreground">{t('ui.env.noSockets')}</p>
      ) : (
        <div className="max-h-44 divide-y overflow-y-auto rounded-lg border">
          {sockets.map((socket) => (
            <button
              type="button"
              key={socket.path}
              aria-pressed={value === socket.path}
              onClick={() => onSelect(socket.path)}
              className="group flex w-full items-center gap-2.5 px-3 py-2.5 text-left outline-offset-[-2px] hover:bg-muted aria-pressed:bg-primary/5 motion-safe:transition-colors"
            >
              <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-input group-aria-pressed:border-primary group-aria-pressed:bg-primary">
                {value === socket.path && <Check className="size-3 text-primary-foreground" strokeWidth={3} />}
              </span>
              <span className="grid min-w-0 flex-1 items-center gap-x-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
                <span className="truncate text-compact font-medium" title={socket.label}>
                  {socket.label === 'System Default' ? t('ui.common.default') : socket.label}
                </span>
                <code dir="ltr" className="truncate text-xs text-muted-foreground" title={socket.path}>
                  {socket.path}
                </code>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                <span
                  aria-hidden
                  className={
                    socket.accessible
                      ? 'size-1.5 rounded-full bg-emerald-500'
                      : 'size-1.5 rounded-full bg-muted-foreground/60'
                  }
                />
                {socket.accessible ? t('ui.env.accessible') : socket.exists ? t('ui.env.denied') : t('ui.env.missing')}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
