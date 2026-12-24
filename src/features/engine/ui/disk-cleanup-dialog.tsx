import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HardDrive, CircleCheck, CircleAlert, RefreshCw } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { LoadingState } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { getErrorMessage } from '@/shared/lib/errors'
import { formatBytes } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import { useDiskCleanup, type CleanupStep } from '@/features/engine/api/use-disk-cleanup'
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
  const { details, steps, blocked, run, busy, error, refresh } = useDiskCleanup(envId)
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
  const preview = !steps.length && !failure && !busy && !details.isFetching && !!current
  const disabled = !chosen.length || chosen.some((c) => blocked(c.key) || c.incomplete || !c.candidates.length)
  const description = (category: (typeof categories)[number]) =>
    t(
      category.key === 'volumes' && data?.anonymous_volumes_only
        ? 'ui.dashboard.anonymousVolumes'
        : category.description
    )
  const amount = (category: (typeof categories)[number]) =>
    category.incomplete
      ? t('ui.stacks.unknown')
      : t('ui.dashboard.estimateItems', {
          count: String(category.candidates.length),
          size: formatBytes(category.bytes),
        })
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      disableClose={busy}
      icon={HardDrive}
      widthClassName="w-[min(800px,94vw)]"
      title={t(steps.length ? 'ui.dashboard.cleanupResult' : 'ui.dashboard.usage')}
      headerActions={
        preview ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('ui.common.refresh')}
            title={t('ui.common.refresh')}
            onClick={reset}
          >
            <RefreshCw />
          </Button>
        ) : undefined
      }
      footer={
        <div className="flex items-center justify-end gap-2">
          {preview && (
            <span className="mr-auto text-xs text-muted-foreground tabular-nums">
              {selected.length
                ? t('ui.dashboard.estimate', { size: formatBytes(estimate) })
                : t('ui.dashboard.selectTypes')}
            </span>
          )}
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('ui.common.close')}
          </Button>
          {preview && (
            <Button disabled={disabled} onClick={() => setConfirming(true)}>
              {t('ui.dashboard.reviewCleanup')}
            </Button>
          )}
          {!busy && (failure || steps.length > 0) && (
            <Button onClick={reset}>{t(failure ? 'ui.common.retry' : 'ui.dashboard.reviewAgain')}</Button>
          )}
        </div>
      }
    >
      {steps.length ? (
        <CleanupResults steps={steps} />
      ) : busy || details.isFetching ? (
        <LoadingState className="min-h-60" />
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
                return (
                  <div
                    key={c.key}
                    className={cn(
                      'flex items-center gap-2 rounded-lg border pl-3 transition-colors',
                      active === c.key ? 'border-primary/60 bg-primary/5' : 'hover:bg-muted/40'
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
                      <span className="text-xs text-muted-foreground tabular-nums">{amount(c)}</span>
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
                <div className="max-h-[45vh] space-y-3 overflow-y-auto">
                  <ul className="divide-y rounded-lg border px-3 text-sm tabular-nums">
                    {chosen.map((c) => (
                      <li key={c.key} className="flex justify-between gap-3 py-2">
                        <span>{t(c.label)}</span>
                        <span>{amount(c)}</span>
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

export function CleanupResults({ steps }: { steps: CleanupStep[] }) {
  const { t } = useTranslation()
  return (
    <ul aria-live="polite" className="divide-y text-sm">
      {steps.map((step) => (
        <li key={step.key} className="flex items-center justify-between gap-4 py-3">
          <span className="shrink-0 font-medium">{t(diskCategories.find((c) => c.key === step.key)!.label)}</span>
          {step.status === 'success' ? (
            <span className="flex items-center gap-2">
              <CircleCheck className="size-4 text-emerald-600" />
              {t('ui.images.pruned', { count: String(step.result.deleted_count), size: step.result.reclaimed })}
            </span>
          ) : step.status === 'failed' ? (
            <span role="alert" className="flex items-center gap-2 break-all text-destructive select-text">
              <CircleAlert className="size-4 shrink-0" />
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
