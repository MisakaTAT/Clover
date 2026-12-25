import { CircleAlert } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { formatAppError, resolveAppError } from '@/shared/lib/errors'
import type { OperationTask } from '@/features/tasks/model/tasks'
import { taskAction } from '@/features/tasks/model/task-presentation'

export function TaskErrorDialog({
  task,
  environment,
  close,
}: {
  task: OperationTask
  environment: string
  close: () => void
}) {
  const error = resolveAppError(task.error)
  const target = task.kind === 'transfer' ? task.target : undefined
  return (
    <StandardDialog open onOpenChange={close} icon={CircleAlert} title={taskAction(task)}>
      <div className="space-y-2 text-sm wrap-anywhere select-text">
        {(environment || task.name || target) && (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {task.name && (
              <span
                className={
                  task.kind === 'report' ? 'font-mono font-medium text-foreground' : 'font-medium text-foreground'
                }
              >
                {task.name}
              </span>
            )}
            {target && <span>{target}</span>}
            {environment && <span className="ml-auto">{environment}</span>}
          </p>
        )}
        {task.kind === 'transfer' && <p className="font-mono text-xs">{task.path}</p>}
        <p
          role="alert"
          className="-mr-3 max-h-56 overflow-y-auto overscroll-contain pr-3 whitespace-pre-wrap text-destructive"
        >
          {formatAppError(error)}
        </p>
        {error.action && error.action !== error.detail && <p>{error.action}</p>}
      </div>
    </StandardDialog>
  )
}
