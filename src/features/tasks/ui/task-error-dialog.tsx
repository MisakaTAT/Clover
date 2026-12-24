import { CircleAlert } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { resolveAppError } from '@/shared/lib/errors'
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
  const { message, detail, action } = resolveAppError(task.error)
  const context = [environment, task.name, task.kind === 'transfer' && task.target].filter(Boolean).join(' · ')
  return (
    <StandardDialog open onOpenChange={close} icon={CircleAlert} title={taskAction(task)}>
      <div className="space-y-2 text-sm wrap-anywhere select-text">
        {context && <p className="text-xs text-muted-foreground">{context}</p>}
        {task.kind === 'transfer' && <p className="font-mono text-xs">{task.path}</p>}
        <p role="alert" className="whitespace-pre-wrap text-destructive">
          {message}
        </p>
        {detail && detail !== message && (
          <pre className="max-h-56 overflow-auto text-xs whitespace-pre-wrap">{detail}</pre>
        )}
        {action && action !== detail && <p>{action}</p>}
      </div>
    </StandardDialog>
  )
}
