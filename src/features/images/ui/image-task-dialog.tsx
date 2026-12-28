import { ProgressBar } from '@/shared/components/progress-bar'
import { AutoScrollLog } from '@/shared/components/auto-scroll-log'
import { titles, label, checkCounts, exportPath } from '@/features/images/model/image-task-labels'
import { updateBadges } from '@/features/images/lib/image-updates'
import { ImageTaskStatus } from '@/features/images/ui/image-task-status'
import type { ImageOperation, ImageUpdateCheckResult } from '@/types/app-bindings'
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, RotateCcw } from 'lucide-react'
import { ImageIcon } from '@/shared/lib/resource-icons'
import { isActive } from '@/features/tasks/model/tasks'
import { type ImageTask } from '@/features/images/model/image-tasks'
import { ImagePullProgressPanel } from '@/features/images/ui/image-pull-progress'
import { Details } from '@/shared/components/expandable'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { DialogAction } from '@/shared/components/dialog-action'
import { formatAppError, translateErrorCode, resolveAppError } from '@/shared/lib/errors'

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
                ? 'max-w-2/3 text-right wrap-anywhere whitespace-pre-wrap ' + updateBadges.error.textClass
                : 'shrink-0 text-xs font-medium ' + updateBadges[row.status].textClass
            }
          >
            {row.error ? translateErrorCode(row.error_detail ?? row.error) : t(updateBadges[row.status].label)}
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
    [t('ui.images.checkUpdates'), updates, updateBadges.update_available.textClass],
    [t('ui.images.checkSkipped'), skipped, ''],
    [t('ui.images.checkErrors'), failed, updateBadges.error.textClass],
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
            <Details key={status}>
              <summary
                className={
                  'cursor-pointer rounded-sm py-2 text-xs font-medium focus-visible:-outline-offset-2 ' +
                  updateBadges[status].textClass
                }
              >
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
            </Details>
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
              <div className="-mr-3 max-h-[38vh] divide-y overflow-y-auto overscroll-contain pr-3 select-text">
                <CheckResults results={results} />
              </div>
            </>
          ) : isActive(task) ? (
            <ProgressBar value={(checked / request.images.length) * 100} />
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
            <ProgressBar value={transfer.percent} className="mt-2" />
          )}
        </div>
      )}
      {log && <AutoScrollLog text={log} className="max-h-[38vh] rounded-lg border bg-muted/40 p-3" />}
      {request.kind !== 'check' && !log && !pull && !transfer && task.state === 'running' && (
        <p className="text-xs text-muted-foreground">{t('ui.common.preparing')}</p>
      )}
      {task.state === 'failed' && !results?.length && (
        <div
          role="alert"
          className="max-h-36 overflow-auto rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-destructive select-text"
        >
          {formatAppError(resolveAppError(error))}
        </div>
      )}
    </div>
  )
}

interface Props {
  task: ImageTask
  checking: boolean
  close: () => void
  retry: (request: ImageOperation) => void
}

export function ImageTaskDialog({ task, checking, close, retry }: Props) {
  const { t } = useTranslation()
  const partialCheck = task.request.kind === 'check' && task.state === 'partial'
  function retryTask() {
    if (!partialCheck) return retry(task.request)
    const { results = [] } = task.progress.read()
    retry({ kind: 'check', images: results.filter((row) => row.status === 'error').map((row) => row.image) })
  }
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
            <DialogAction
              label={t(partialCheck ? 'ui.workbench.retryFailed' : 'ui.common.retry')}
              disabled={task.request.kind === 'check' && checking}
              onClick={retryTask}
            >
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
