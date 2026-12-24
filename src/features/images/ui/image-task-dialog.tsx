import { titles, label, checkSummary } from '@/features/images/model/image-task-labels'
import { updateBadges } from '@/features/images/lib/image-updates'
import { TaskState } from '@/features/images/ui/image-task-row'
import type { ImageOperation } from '@/types/app-bindings'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Package, RotateCw } from 'lucide-react'
import { isActive } from '@/features/tasks/model/tasks'
import { type ImageTask } from '@/features/images/model/image-tasks'
import { ImagePullProgressPanel } from '@/features/images/ui/image-pull-progress'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { getErrorDescription, getErrorMessage } from '@/shared/lib/errors'

function exportPath({ directory, file_name }: Extract<ImageOperation, { kind: 'export' }>) {
  const separator = directory.includes('\\') ? '\\' : '/'
  const name = /\.tar$/i.test(file_name) ? file_name : file_name + '.tar'
  return directory.replace(/[\\/]$/, '') + separator + name
}

function Output({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <pre
      ref={ref}
      onScroll={(event) => {
        const el = event.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
      className="max-h-[38vh] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap select-text"
    >
      {text}
    </pre>
  )
}

function Detail({ task }: { task: ImageTask }) {
  const { t } = useTranslation()
  const { request, error } = task
  const {
    pull,
    log,
    transfer,
    checked = 0,
    results,
  } = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  return (
    <div className="min-w-0 space-y-3">
      {request.kind === 'check' ? (
        <div className="space-y-3 text-xs">
          {results ? (
            <>
              <p className="text-muted-foreground">{checkSummary(results, request.images.length)}</p>
              <div className="max-h-[38vh] divide-y overflow-auto select-text">
                {results.map((row) => (
                  <div key={row.image} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 font-mono wrap-anywhere">{row.image}</span>
                    <span
                      className={row.error ? 'max-w-1/2 text-right text-destructive' : 'shrink-0 text-muted-foreground'}
                    >
                      {row.error
                        ? t(`backend.errors.${row.error}.message`, { defaultValue: row.error })
                        : t(updateBadges[row.status].label)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary motion-safe:transition-[width]"
                style={{ width: (checked / request.images.length) * 100 + '%' }}
              />
            </div>
          )}
        </div>
      ) : pull ? (
        <ImagePullProgressPanel progress={pull} />
      ) : (
        <div className="space-y-1 font-mono text-xs wrap-anywhere select-text">
          <p>{label(request)}</p>
          {request.kind === 'export' && <p className="text-muted-foreground">{exportPath(request)}</p>}
          {request.kind === 'build' && request.options.context.kind === 'archive' && (
            <p className="text-muted-foreground">{request.options.context.path}</p>
          )}
        </div>
      )}
      {transfer && (
        <div className="space-y-2 text-xs text-muted-foreground tabular-nums">
          {request.kind === 'build' && <span className="mr-2">{t('ui.images.uploadContext')}</span>}
          {[transfer.transferred, transfer.total].filter(Boolean).join(' / ')}
          {transfer.percent != null && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary motion-safe:transition-[width]"
                style={{ width: transfer.percent + '%' }}
              />
            </div>
          )}
        </div>
      )}
      {log && <Output text={log} />}
      {request.kind !== 'check' && !log && !pull && !transfer && task.state === 'running' && (
        <p className="text-xs text-muted-foreground">{t('ui.common.preparing')}</p>
      )}
      {task.state === 'failed' && !results && (
        <div
          role="alert"
          className="max-h-36 overflow-auto rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-destructive select-text"
        >
          {[getErrorMessage(error), getErrorDescription(error)].filter(Boolean).join('\n')}
        </div>
      )}
    </div>
  )
}

interface Props {
  task: ImageTask
  close: () => void
  retry: (request: ImageOperation) => void
}

export function ImageTaskDialog({ task, close, retry }: Props) {
  const { t } = useTranslation()
  return (
    <StandardDialog
      open
      onOpenChange={close}
      icon={Package}
      title={t(titles[task.request.kind])}
      widthClassName="w-[min(600px,94vw)]"
      headerActions={<TaskState task={task} />}
      footer={
        <div className="flex items-center justify-end gap-2">
          {isActive(task) && (
            <Button variant="outline" disabled={task.state === 'cancelling'} onClick={task.cancel}>
              {t('ui.common.cancel')}
            </Button>
          )}
          {(task.state === 'failed' || task.state === 'cancelled') && (
            <Button variant="outline" onClick={() => retry(task.request)}>
              <RotateCw />
              {t('ui.common.retry')}
            </Button>
          )}
          <Button onClick={close}>{isActive(task) ? t('ui.images.background') : t('ui.common.close')}</Button>
        </div>
      }
    >
      <Detail key={task.id} task={task} />
    </StandardDialog>
  )
}
