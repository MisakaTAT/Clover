import { TemplateProgress } from '@/features/tasks/ui/template-progress'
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
    <span className="flex min-w-0 items-center gap-3">
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block truncate font-medium" title={hint || title}>
          {title}
        </span>
        {(environment || action) && (
          <span className="flex items-baseline gap-2 text-muted-foreground">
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
        {progress != null && (
          <span
            role="progressbar"
            aria-label={title}
            aria-valuenow={Math.round(progress)}
            className="block h-1 overflow-hidden rounded-full bg-muted"
          >
            <span
              className="block h-full bg-primary motion-safe:transition-[width]"
              style={{ width: progress + '%' }}
            />
          </span>
        )}
      </span>
      <span className="flex max-w-[60%] min-w-0 flex-col items-end gap-1">
        <TaskStatus
          state={task.state}
          label={status ?? (progress != null && task.state === 'running' ? Math.round(progress) + '%' : undefined)}
        />
        {(summary || failure) && (
          <span className="flex max-w-full items-baseline gap-2 text-muted-foreground tabular-nums">
            {summary && (
              <span className="truncate" title={summary}>
                {summary}
              </span>
            )}
            {failure && <span className="shrink-0 text-destructive">{failure}</span>}
          </span>
        )}
      </span>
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
  const sources =
    task.kind !== 'templates' || !task.sync
      ? []
      : isActive(task)
        ? task.sync
        : task.sync.filter((s) => s.phase === 'updated' || s.phase === 'unchanged' || s.phase === 'failed')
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
      {sources.length > 0 && (
        <div className="col-start-1 row-start-2 min-w-0 pt-1">
          <TemplateProgress sources={sources} />
        </div>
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
