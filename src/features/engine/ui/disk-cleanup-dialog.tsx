import { DialogAction } from '@/shared/components/dialog-action'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HardDrive, RefreshCw, RotateCcw } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { LoadingState } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { getErrorMessage } from '@/shared/lib/errors'
import { formatBytes } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import { CleanupResultsDialog } from '@/features/engine/ui/cleanup-results-dialog'
import { useDiskCleanup } from '@/features/engine/api/use-disk-cleanup'
import { diskCategories, cleanupPreview, type DiskCategory } from '@/features/engine/model/disk-cleanup'
import { DiskItems } from '@/features/engine/ui/disk-items'

interface Props {
  envId: string
  active: DiskCategory
  onChange: (key: DiskCategory) => void
  onClose: () => void
}

export function DiskCleanupDialog({ envId, active, onChange, onClose }: Props) {
  const { t } = useTranslation()
  const { details, task, blocked, run, busy, error, refresh } = useDiskCleanup(envId)
  const { data } = details
  const [selected, setSelected] = useState<DiskCategory[]>([])
  const [confirming, setConfirming] = useState(false)
  const categories = useMemo(
    () => (data ? diskCategories.map((c) => ({ ...c, ...cleanupPreview(data, c.key) })) : []),
    [data]
  )
  const current = categories.find((c) => c.key === active)
  const chosen = categories.filter((c) => selected.includes(c.key))
  const volume = chosen.find((c) => c.key === 'volumes')
  const estimate = chosen.reduce((sum, c) => sum + c.bytes, 0)
  const failure = error ?? details.error
  const reset = () => {
    setSelected([])
    setConfirming(false)
    refresh()
  }
  if (task?.steps?.length)
    return <CleanupResultsDialog steps={task.steps} state={task.state} close={onClose} onReviewAgain={reset} />
  const preview = !failure && !busy && !details.isFetching && !!current
  const disabled = !chosen.length || chosen.some((c) => blocked(c.key) || c.incomplete || !c.candidates.length)
  const description = (category: (typeof categories)[number]) =>
    t(
      category.key === 'volumes' && data?.anonymous_volumes_only
        ? 'ui.dashboard.anonymousVolumes'
        : category.description
    )
  const amount = (category: (typeof categories)[number]) =>
    category.incomplete ? (
      t('ui.stacks.unknown')
    ) : (
      <span className="flex flex-wrap justify-between gap-x-2 tabular-nums">
        <span>{t('ui.dashboard.estimateItems', { count: String(category.candidates.length) })}</span>
        <span className="font-medium whitespace-nowrap text-foreground">{formatBytes(category.bytes)}</span>
      </span>
    )
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      icon={HardDrive}
      widthClassName="w-[min(800px,94vw)]"
      heightClassName="h-[min(80vh,640px)]"
      title={t('ui.dashboard.usage')}
      headerActions={
        preview ? (
          <DialogAction label={t('ui.common.refresh')} onClick={reset}>
            <RefreshCw />
          </DialogAction>
        ) : !busy && failure && !details.isFetching ? (
          <DialogAction label={t('ui.common.retry')} onClick={reset}>
            <RotateCcw />
          </DialogAction>
        ) : undefined
      }
      footer={
        preview && (
          <div className="flex items-center justify-end gap-2">
            <span className="mr-auto text-xs text-muted-foreground tabular-nums">
              {selected.length
                ? t('ui.dashboard.estimate', { size: formatBytes(estimate) })
                : t('ui.dashboard.selectTypes')}
            </span>
            <Button disabled={disabled} onClick={() => setConfirming(true)}>
              {t('ui.dashboard.reviewCleanup')}
            </Button>
          </div>
        )
      }
    >
      {busy || details.isFetching ? (
        <LoadingState />
      ) : failure ? (
        <p role="alert" className="text-sm break-all text-destructive">
          {getErrorMessage(failure)}
        </p>
      ) : (
        data &&
        current && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {categories.map((c) => {
                const checked = selected.includes(c.key)
                const isActive = active === c.key
                return (
                  <div
                    key={c.key}
                    className={cn(
                      'relative flex items-center gap-2 rounded-lg border pl-3 transition-colors',
                      checked
                        ? isActive
                          ? 'border-primary bg-primary/[0.08] after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary'
                          : 'border-primary/50 bg-primary/[0.05] hover:bg-primary/[0.08]'
                        : isActive
                          ? 'border-foreground/25 bg-muted/50 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-foreground/50'
                          : 'hover:bg-muted/40'
                    )}
                  >
                    <Checkbox
                      aria-label={t(c.label)}
                      checked={checked}
                      disabled={!checked && (c.incomplete || !c.candidates.length || blocked(c.key))}
                      onCheckedChange={(value) => {
                        setSelected(value ? [...selected, c.key] : selected.filter((key) => key !== c.key))
                        if (value) onChange(c.key)
                      }}
                    />
                    <button
                      aria-pressed={active === c.key}
                      className="flex min-w-0 flex-1 flex-col gap-1 py-2.5 pr-2 text-left"
                      onClick={() => onChange(c.key)}
                    >
                      <span className="text-sm font-medium">{t(c.label)}</span>
                      <span className="w-full text-xs text-muted-foreground tabular-nums">{amount(c)}</span>
                    </button>
                  </div>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              {current.incomplete
                ? t('ui.dashboard.incomplete')
                : blocked(active)
                  ? t('ui.dashboard.busy')
                  : description(current)}
            </p>
            <DiskItems key={active} envId={envId} category={active} items={data[active]} />
            <ConfirmDialog
              open={confirming && !disabled}
              onOpenChange={setConfirming}
              title={t('ui.dashboard.confirmCleanup')}
              destructive
              confirmText={t('ui.dashboard.clean')}
              description={t('ui.dashboard.scope')}
              extra={
                <div className="-mr-3 max-h-[45vh] space-y-3 overflow-y-auto overscroll-contain pr-3">
                  <ul className="divide-y rounded-lg border px-3 text-sm tabular-nums">
                    {chosen.map((c) => (
                      <li key={c.key} className="flex justify-between gap-3 py-2">
                        <span>{t(c.label)}</span>
                        <span className="min-w-36 text-muted-foreground">{amount(c)}</span>
                      </li>
                    ))}
                    <li className="py-2 text-right font-medium">
                      {t('ui.dashboard.estimate', { size: formatBytes(estimate) })}
                    </li>
                  </ul>
                  {volume && <p className="text-xs text-destructive">{description(volume)}</p>}
                </div>
              }
              onConfirm={() => {
                run(selected)
                setSelected([])
              }}
            />
          </div>
        )
      )}
    </StandardDialog>
  )
}
