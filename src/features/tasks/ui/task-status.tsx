import { useTranslation } from 'react-i18next'
import { Ban, CheckCircle2, CircleAlert, Loader2 } from 'lucide-react'
import { isActive, type TaskState } from '@/features/tasks/model/tasks'
const states = {
  running: 'ui.images.running',
  cancelling: 'ui.images.cancelling',
  cancelled: 'ui.images.cancelled',
  failed: 'ui.images.failed',
  completed: 'ui.images.completed',
} as const

export function TaskStatus({ state, progress }: { state: TaskState; progress?: string }) {
  const { t } = useTranslation()
  const active = isActive({ state })
  const Icon = active ? Loader2 : state === 'completed' ? CheckCircle2 : state === 'failed' ? CircleAlert : Ban
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums">
      <Icon
        className={
          active
            ? 'size-3.5 animate-spin text-primary'
            : state === 'completed'
              ? 'size-3.5 text-emerald-500'
              : state === 'failed'
                ? 'size-3.5 text-destructive'
                : 'size-3.5 text-muted-foreground'
        }
      />
      {state === 'running' && progress ? progress : t(states[state])}
    </span>
  )
}
