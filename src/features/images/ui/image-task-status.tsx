import { titles, label, imageProgress, hasImageDetail } from '@/features/images/model/image-task-labels'
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { TaskStatus } from '@/features/tasks/ui/task-status'
import { type ImageTask } from '@/features/images/model/image-tasks'

export function ImageTaskStatus({ task, open }: { task: ImageTask; open?: (id: string) => void }) {
  const { t } = useTranslation()
  const progress = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  const text = imageProgress(task.request, progress).label ?? (open ? t(titles[task.request.kind]) : undefined)
  const status = <TaskStatus state={task.state} label={task.state === 'running' ? text : undefined} />
  if (!open || !hasImageDetail(task, progress)) return status
  return (
    <button
      type="button"
      className="flex max-w-full cursor-pointer items-center"
      title={t(titles[task.request.kind]) + ' · ' + label(task.request)}
      onClick={() => open(task.id)}
    >
      {status}
    </button>
  )
}
