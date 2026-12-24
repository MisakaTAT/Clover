import { useTranslation } from 'react-i18next'
import type { AppstoreSyncProgress } from '@/types/app-bindings'
import { resolveAppError } from '@/shared/lib/errors'

const labels = {
  checking: 'ui.appStore.checking',
  downloading: 'ui.appStore.downloading',
  applying: 'ui.appStore.applying',
  updated: 'ui.appStore.updated',
  unchanged: 'ui.appStore.unchanged',
  failed: 'ui.tasks.failed',
} as const
export function TemplateProgress({ sources }: { sources: AppstoreSyncProgress[] }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2 text-left text-xs text-muted-foreground">
      {sources.map((source) => {
        const { source_id, source_name, phase, percent, error } = source
        const failure = error && resolveAppError(error)
        const value = phase === 'downloading' ? percent : null
        return (
          <div key={source_id} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-foreground" title={source_name}>
                {source_name}
              </span>
              <span className={failure ? 'shrink-0 text-destructive' : 'shrink-0 tabular-nums'}>
                {t(labels[phase])}
                {value != null && ' ' + value + '%'}
              </span>
            </div>
            {value != null && (
              <div
                className="h-1 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-label={source_name}
                aria-valuenow={value}
              >
                <div className="h-full bg-primary motion-safe:transition-[width]" style={{ width: value + '%' }} />
              </div>
            )}
            {failure && (
              <p
                role="alert"
                className="max-h-24 overflow-auto wrap-anywhere whitespace-pre-wrap text-destructive select-text"
              >
                {failure.message}
                {failure.detail && failure.detail !== failure.message && '\n' + failure.detail}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
