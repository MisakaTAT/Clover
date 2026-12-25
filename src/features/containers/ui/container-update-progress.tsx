import { CheckCircle2, CircleArrowUp, Loader2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Task } from '@/features/tasks/model/tasks'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { formatAppError, resolveAppError } from '@/shared/lib/errors'
import type { ContainerUpdateStep } from '@/types/app-bindings'

const steps = {
  pull: 'ui.run.pullImage',
  stop: 'ui.containers.updateStop',
  create: 'ui.containers.updateCreate',
  start: 'ui.containers.updateStart',
  rollback: 'ui.containers.restoring',
} as const satisfies Record<ContainerUpdateStep, string>

type UpdateTask = Extract<Task, { kind: 'container' }>

export function ContainerUpdateProgress({ task, close }: { task: UpdateTask; close: () => void }) {
  const { t } = useTranslation()
  const error = task.error ? resolveAppError(task.error) : null
  const rollback = error?.params.rollback
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={t(task.title) + ' · ' + task.name}
      icon={CircleArrowUp}
    >
      <div className="space-y-3 text-sm" role="status">
        <p className="font-mono text-xs wrap-anywhere text-muted-foreground">{task.image}</p>
        {!task.stages.length && !error && <p>{t('ui.common.preparing')}</p>}
        {task.stages.map((step, index) => {
          const last = index === task.stages.length - 1
          const failed = task.stages[index + 1] === 'rollback' || (last && error && rollback !== 'restored')
          return (
            <div key={step} className="flex items-center gap-2">
              {failed ? (
                <XCircle className="size-4 shrink-0 text-destructive" />
              ) : last && task.state === 'running' ? (
                <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
              ) : (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              )}
              {t(steps[step])}
            </div>
          )
        })}
        {error && (
          <div role="alert" className="space-y-2">
            <p className="-mr-3 max-h-40 overflow-y-auto overscroll-contain pr-3 wrap-anywhere whitespace-pre-wrap text-destructive select-text">
              {formatAppError(error)}
            </p>
            {rollback && (
              <p>
                {t(
                  rollback === 'restored'
                    ? 'ui.containers.restored'
                    : rollback === 'unknown'
                      ? 'ui.containers.restoreUnknown'
                      : 'ui.containers.restoreFailed'
                )}
              </p>
            )}
          </div>
        )}
      </div>
    </StandardDialog>
  )
}
