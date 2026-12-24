import { useTranslation } from 'react-i18next'
import { Ban, CheckCircle2, CircleAlert, Loader2 } from 'lucide-react'
import { taskStateLabels, type TaskState } from '@/features/tasks/model/tasks'

const styles = {
  running: [Loader2, 'animate-spin text-primary'],
  cancelling: [Loader2, 'animate-spin text-muted-foreground'],
  completed: [CheckCircle2, 'text-emerald-500'],
  failed: [CircleAlert, 'text-destructive'],
  partial: [CircleAlert, 'text-amber-500'],
  cancelled: [Ban, 'text-muted-foreground'],
} as const

export function TaskStatus({ state, label }: { state: TaskState; label?: string }) {
  const { t } = useTranslation()
  const [Icon, color] = styles[state]
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums">
      <Icon className={'size-3.5 ' + color} />
      {label ?? t(taskStateLabels[state])}
    </span>
  )
}
