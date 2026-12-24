import { titles, states, label } from '@/features/images/model/image-task-labels'
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, CheckCircle2, ChevronRight, CircleAlert, Loader2 } from 'lucide-react'
import { isActive, type ImageTask } from '@/features/images/model/image-tasks'

export function TaskState({ task, compact = false }: { task: ImageTask; compact?: boolean }) {
  const { t } = useTranslation()
  const { pull, transfer, checked = 0 } = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  const percent = pull?.percent ?? (transfer?.percent === 100 ? null : transfer?.percent)
  const active = isActive(task)
  const Icon = active
    ? Loader2
    : task.state === 'completed'
      ? CheckCircle2
      : task.state === 'failed'
        ? CircleAlert
        : Ban
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums">
      <Icon
        className={
          active
            ? 'size-3.5 shrink-0 animate-spin text-primary'
            : task.state === 'completed'
              ? 'size-3.5 text-emerald-500'
              : task.state === 'failed'
                ? 'size-3.5 text-destructive'
                : 'size-3.5 text-muted-foreground'
        }
      />
      <span className="truncate">
        {task.state === 'running' && task.request.kind === 'check'
          ? checked + ' / ' + task.request.images.length
          : task.state === 'running' && percent != null
            ? Math.round(percent) + '%'
            : compact && task.state === 'running'
              ? t(titles[task.request.kind])
              : t(states[task.state])}
      </span>
    </span>
  )
}

export function ImageTaskButton({ task, open }: { task: ImageTask; open: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className="flex max-w-full cursor-pointer items-center"
      title={t(titles[task.request.kind]) + ' · ' + label(task.request)}
      onClick={() => open(task.id)}
    >
      <TaskState task={task} compact />
    </button>
  )
}

export function ImageTaskRow({ item, select }: { item: ImageTask; select: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className="flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-3 text-left text-sm hover:bg-muted/60"
      onClick={() => select(item.id)}
    >
      <span className="shrink-0 text-xs text-muted-foreground">{t(titles[item.request.kind])}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-xs" title={label(item.request)}>
        {label(item.request)}
      </span>
      <TaskState task={item} />
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  )
}
