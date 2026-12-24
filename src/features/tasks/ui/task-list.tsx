import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, FolderOpen } from 'lucide-react'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import {
  imagePresentation,
  operationPresentation,
  type TaskPresentation,
} from '@/features/tasks/model/task-presentation'
import { isActive, type Task } from '@/features/tasks/model/tasks'
import type { ImageTask } from '@/features/images/model/image-tasks'
import { TaskStatus } from '@/features/tasks/ui/task-status'
import { Button } from '@/shared/ui/button'
import { toastAppError } from '@/shared/lib/errors'

type SelectTask = (task: Task) => void
function ImageRow({ task, environment, select }: { task: ImageTask; environment: string; select: SelectTask }) {
  const progress = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  return <TaskRow task={task} select={select} view={imagePresentation(task, progress, environment)} />
}
function TaskRow({ task, select, view }: { task: Task; select: SelectTask; view: TaskPresentation }) {
  const { t } = useTranslation()
  const { title, environment, action, summary, failure, hint, detail, destination, status, percent } = view
  const progress = isActive(task) && percent != null ? Math.min(100, Math.max(0, percent)) : null
  const content = (
    <span className="min-w-0 space-y-1">
      <span className="flex items-center justify-between gap-3">
        <span className="truncate font-medium" title={hint || title}>
          {title}
        </span>
        <TaskStatus
          state={task.state}
          label={status ?? (progress != null && task.state === 'running' ? Math.round(progress) + '%' : undefined)}
        />
      </span>
      {(environment || action || summary || failure) && (
        <span className="flex items-baseline gap-2 text-muted-foreground">
          {(environment || action) && (
            <span className="flex min-w-0 items-baseline gap-2">
              {environment && (
                <span className="truncate text-foreground/80" title={environment}>
                  {environment}
                </span>
              )}
              {action && (
                <span className="truncate" title={action}>
                  {action}
                </span>
              )}
            </span>
          )}
          {(summary || failure) && (
            <span className="ml-auto flex max-w-[70%] shrink-0 gap-2 tabular-nums first:ml-0 first:max-w-full">
              {summary && (
                <span className="truncate" title={summary}>
                  {summary}
                </span>
              )}
              {failure && <span className="shrink-0 text-destructive">{failure}</span>}
            </span>
          )}
        </span>
      )}
      {progress != null && (
        <span
          role="progressbar"
          aria-label={title}
          aria-valuenow={Math.round(progress)}
          className="block h-1 overflow-hidden rounded-full bg-muted"
        >
          <span className="block h-full bg-primary motion-safe:transition-[width]" style={{ width: progress + '%' }} />
        </span>
      )}
    </span>
  )
  const row =
    'grid w-full grid-cols-[minmax(0,1fr)_minmax(1.75rem,max-content)] items-center gap-1.5 py-2.5 pr-1.5 pl-3 text-left text-xs'
  if (detail)
    return (
      <button type="button" className={row + ' cursor-pointer hover:bg-muted/60'} onClick={() => select(task)}>
        {content}
        <ChevronRight className="size-3.5 justify-self-center text-muted-foreground" />
      </button>
    )
  return (
    <div className={row}>
      {content}
      {destination && (
        <Button
          variant="ghost"
          size="icon-sm"
          title={t('ui.tasks.reveal')}
          aria-label={t('ui.tasks.reveal')}
          onClick={() => void revealItemInDir(destination).catch((error) => toastAppError(error))}
        >
          <FolderOpen />
        </Button>
      )}
      {task.kind === 'image' && task.state === 'running' && (
        <Button variant="outline" size="xs" onClick={task.cancel}>
          {t('ui.tasks.cancel')}
        </Button>
      )}
    </div>
  )
}
export function TaskList({
  tasks,
  environment,
  select,
}: {
  tasks: Task[]
  environment: (task: Task) => string
  select: SelectTask
}) {
  return (
    <div className="max-h-[min(52vh,26rem)] divide-y overflow-y-auto overscroll-contain">
      {tasks.map((task) =>
        task.kind === 'image' ? (
          <ImageRow key={task.id} task={task} environment={environment(task)} select={select} />
        ) : (
          <TaskRow key={task.id} task={task} select={select} view={operationPresentation(task, environment(task))} />
        )
      )}
    </div>
  )
}
