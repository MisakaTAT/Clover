import { titles, label } from '@/features/images/model/image-task-labels'
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { TaskStatus } from '@/features/tasks/ui/task-status'
import { type ImageTask } from '@/features/images/model/image-tasks'

export function TaskState({ task, compact = false }: { task: ImageTask; compact?: boolean }) {
  const { t } = useTranslation()
  const { pull, transfer, checked = 0 } = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  const percent = pull?.percent ?? (transfer?.percent === 100 ? null : transfer?.percent)
  const progress =
    task.request.kind === 'check'
      ? checked + ' / ' + task.request.images.length
      : percent != null
        ? Math.round(percent) + '%'
        : compact
          ? t(titles[task.request.kind])
          : undefined
  return <TaskStatus state={task.state} label={task.state === 'running' ? progress : undefined} />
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
