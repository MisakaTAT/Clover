import { useSyncExternalStore } from 'react'
import { CircleCheck, CircleAlert, CircleMinus, LoaderCircle } from 'lucide-react'
import type { ImageTask } from '@/features/images/model/image-tasks'
import { isActive, type Task } from '@/features/tasks/model/tasks'

function ProgressRing({ value }: { value?: number | null }) {
  if (value == null) return <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
  const percent = Math.min(100, Math.max(0, value))
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden className="-rotate-90">
      <circle cx="10" cy="10" r="8" opacity="0.22" />
      <circle
        cx="10"
        cy="10"
        r="8"
        pathLength="100"
        strokeDasharray="100"
        strokeDashoffset={100 - percent}
        strokeLinecap="round"
        className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-200"
      />
    </svg>
  )
}

function ImageProgress({ task }: { task: ImageTask }) {
  const { checked = 0, pull, transfer } = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  const percent =
    task.request.kind === 'check' && task.request.images.length
      ? (checked / task.request.images.length) * 100
      : (pull?.percent ?? transfer?.percent)
  return <ProgressRing value={percent} />
}

export function TaskIndicator({ task, active }: { task: Task; active: number }) {
  if (!isActive(task)) {
    const Icon = task.state === 'failed' ? CircleAlert : task.state === 'cancelled' ? CircleMinus : CircleCheck
    return <Icon aria-hidden />
  }
  // Multiple jobs can have incompatible units, so only show a fraction for one running task.
  if (active > 1 || task.state === 'cancelling') return <ProgressRing />
  if (task.kind === 'image') return <ImageProgress task={task} />
  if (task.kind === 'templates') return <ProgressRing value={task.sync?.percent} />
  if (task.kind === 'transfer' && task.total && task.bytes != null)
    return <ProgressRing value={(task.bytes / task.total) * 100} />
  if (task.kind === 'cleanup' && task.steps?.length) {
    const done = task.steps.filter((step) => step.status === 'success' || step.status === 'failed').length
    return <ProgressRing value={(done / task.steps.length) * 100} />
  }
  return <ProgressRing />
}
