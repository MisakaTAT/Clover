import { useTranslation } from 'react-i18next'
import { Ban, CheckCircle2, CircleAlert, CircleMinus, Loader2 } from 'lucide-react'
import { taskStateLabels, type TaskState } from '@/features/tasks/model/tasks'

const styles = {
  running: [Loader2, 'bg-primary/8 text-primary', 'animate-spin'],
  cancelling: [Loader2, 'bg-muted text-muted-foreground', 'animate-spin'],
  completed: [CheckCircle2, 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400', ''],
  failed: [CircleAlert, 'bg-destructive/10 text-destructive', ''],
  partial: [CircleAlert, 'bg-amber-500/10 text-amber-700 dark:text-amber-400', ''],
  skipped: [CircleMinus, 'bg-muted text-muted-foreground', ''],
  cancelled: [Ban, 'bg-muted text-muted-foreground', ''],
} as const

export function TaskStatus({ state, label }: { state: TaskState; label?: string }) {
  const { t } = useTranslation()
  const [Icon, tone, spin] = styles[state]
  return (
    <span
      className={
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs leading-none font-medium whitespace-nowrap tabular-nums ' +
        tone
      }
    >
      <Icon aria-hidden className={spin ? 'size-3 shrink-0 ' + spin : 'size-3 shrink-0'} />
      <span>{label ?? t(taskStateLabels[state])}</span>
    </span>
  )
}
