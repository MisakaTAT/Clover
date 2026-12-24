import { titles, label, checkCounts, exportPath } from '@/features/images/model/image-task-labels'
import { updateBadges } from '@/features/images/lib/image-updates'
import { ImageTaskStatus } from '@/features/images/ui/image-task-status'
import type { ImageOperation, ImageUpdateCheckResult } from '@/types/app-bindings'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, RotateCcw } from 'lucide-react'
import { ImageIcon } from '@/shared/lib/resource-icons'
import { isActive } from '@/features/tasks/model/tasks'
import { type ImageTask } from '@/features/images/model/image-tasks'
import { ImagePullProgressPanel } from '@/features/images/ui/image-pull-progress'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { DialogAction } from '@/shared/components/dialog-action'
import { getErrorDescription, getErrorMessage } from '@/shared/lib/errors'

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

function ResultRows({ results }: { results: ImageUpdateCheckResult[] }) {
  const { t } = useTranslation()
  return (
    <div className="divide-y">
      {results.map((row) => (
        <div key={row.image} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0 font-mono wrap-anywhere">{row.image}</span>
          <span
            className={
              row.error
                ? 'max-w-2/3 text-right wrap-anywhere whitespace-pre-wrap text-destructive'
                : 'shrink-0 text-muted-foreground'
            }
          >
            {row.error
              ? (row.error_detail ?? t(`backend.errors.${row.error}.message`, { defaultValue: row.error }))
              : t(updateBadges[row.status].label)}
          </span>
        </div>
      ))}
    </div>
  )
}
function CheckSummary({ results, total }: { results: ImageUpdateCheckResult[]; total: number }) {
  const { t } = useTranslation()
  const { updates, skipped, failed } = checkCounts(results, total)
  const stats = [
    [t('ui.images.checkTotal'), total, ''],
    [t('ui.images.checkUpdates'), updates, 'text-primary'],
    [t('ui.images.checkSkipped'), skipped, ''],
    [t('ui.images.checkErrors'), failed, 'text-destructive'],
  ] as const
  return (
    <dl className="flex flex-wrap justify-between gap-x-4 gap-y-1 tabular-nums">
      {stats.map(([label, count, color]) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className={count ? 'font-semibold ' + color : 'text-muted-foreground'}>{count}</dd>
        </div>
      ))}
    </dl>
  )
}

function CheckResults({ results }: { results: ImageUpdateCheckResult[] }) {
  const { t } = useTranslation()
  const groups: Record<ImageUpdateCheckResult['status'], ImageUpdateCheckResult[]> = {
    error: [],
    update_available: [],
    up_to_date: [],
    unknown: [],
  }
  for (const row of results) groups[row.status].push(row)
  return (
    <>
      <ResultRows results={[...groups.error, ...groups.update_available]} />
      {(['up_to_date', 'unknown'] as const).map((status) => {
        const rows = groups[status]
        return (
          rows.length > 0 && (
            <details key={status}>
              <summary className="cursor-pointer py-2 text-muted-foreground">
                {t(updateBadges[status].label)}
                <span className="float-right tabular-nums">{rows.length}</span>
              </summary>
              <ul className="divide-y font-mono wrap-anywhere">
                {rows.map((row) => (
                  <li key={row.image} className="py-2">
                    {row.image}
                  </li>
                ))}
              </ul>
            </details>
          )
        )
      })}
    </>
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
              <CheckSummary results={results} total={request.images.length} />
              <div className="max-h-[38vh] divide-y overflow-auto select-text">
                <CheckResults results={results} />
              </div>
            </>
          ) : isActive(task) ? (
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary motion-safe:transition-[width]"
                style={{ width: (checked / request.images.length) * 100 + '%' }}
              />
            </div>
          ) : (
            <span className="text-muted-foreground">{label(request)}</span>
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
          {isActive(task) && transfer.percent != null && transfer.percent < 100 && (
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
      {task.state === 'failed' && !results?.length && (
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
      icon={ImageIcon}
      title={t(titles[task.request.kind])}
      widthClassName="w-[min(600px,94vw)]"
      headerActions={
        <>
          <ImageTaskStatus task={task} />
          {task.state === 'running' && (
            <DialogAction label={t('ui.tasks.cancel')} onClick={task.cancel}>
              <Ban />
            </DialogAction>
          )}
          {(task.state === 'failed' || task.state === 'partial' || task.state === 'cancelled') && (
            <DialogAction label={t('ui.common.retry')} onClick={() => retry(task.request)}>
              <RotateCcw />
            </DialogAction>
          )}
        </>
      }
    >
      <Detail key={task.id} task={task} />
    </StandardDialog>
  )
}
