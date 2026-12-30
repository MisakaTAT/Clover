import { useTranslation } from 'react-i18next'
import { HardDrive, CircleCheck, CircleAlert, RefreshCw } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { LoadingState } from '@/shared/components/loading-state'
import { DialogAction } from '@/shared/components/dialog-action'
import { TaskStatus } from '@/features/tasks/ui/task-status'
import { isActive, type TaskState } from '@/features/tasks/model/tasks'
import type { CleanupStep } from '@/features/engine/api/use-disk-cleanup'
import { volumeCleanupMessage } from '@/features/volumes/api/use-volumes'
import { diskCategories } from '@/features/engine/model/disk-cleanup'

interface Props {
  steps: CleanupStep[]
  state: TaskState
  close: () => void
  onReviewAgain?: () => void
}
export function CleanupResultsDialog({ steps, state, close, onReviewAgain }: Props) {
  const { t } = useTranslation()
  const running = isActive({ state })
  return (
    <StandardDialog
      open
      onOpenChange={close}
      icon={HardDrive}
      widthClassName="w-[min(640px,94vw)]"
      title={t(running ? 'ui.tasks.cleanup' : 'ui.dashboard.cleanupResult')}
      headerActions={
        <>
          <TaskStatus state={state} />
          {onReviewAgain && !running && (
            <DialogAction label={t('ui.dashboard.reviewAgain')} onClick={onReviewAgain}>
              <RefreshCw />
            </DialogAction>
          )}
        </>
      }
    >
      <CleanupResults steps={steps} />
    </StandardDialog>
  )
}

function CleanupResults({ steps }: { steps: CleanupStep[] }) {
  const { t } = useTranslation()
  return (
    <ul aria-live="polite" className="divide-y text-sm">
      {steps.map((step) => (
        <li key={step.key} className="flex items-center justify-between gap-4 py-3">
          <span className="shrink-0 font-medium">{t(diskCategories.find((c) => c.key === step.key)!.label)}</span>
          {step.status === 'success' ? (
            <span className="flex items-center gap-2 tabular-nums">
              <CircleCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              {t('ui.images.pruned', { count: String(step.result.deleted_count), size: step.result.reclaimed })}
            </span>
          ) : step.status === 'volumes' ? (
            <span className="break-all whitespace-pre-line select-text">{volumeCleanupMessage(step.result)}</span>
          ) : step.status === 'failed' ? (
            <span role="alert" className="flex items-start gap-2 break-all text-destructive select-text">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {step.message}
            </span>
          ) : step.status === 'running' ? (
            <LoadingState compact label={t('ui.stacks.inProgress')} />
          ) : (
            <span className="text-muted-foreground">{t('ui.common.preparing')}</span>
          )}
        </li>
      ))}
    </ul>
  )
}
