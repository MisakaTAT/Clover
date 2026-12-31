import { useEffect } from 'react'
import { DashboardCard } from '@/features/engine/ui/dashboard-card'
import { Table, TableHead, TableHeader, TableBody, TableCell, TableRow } from '@/shared/components/table'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { usePageParam } from '@/shared/hooks/use-page-params'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Eraser } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/lib/utils'
import { formatBytes, MISSING_VALUE } from '@/shared/lib/format'
import type { DockerDiskUsage } from '@/types/app-bindings'
import { diskCategories } from '@/features/engine/model/disk-cleanup'
import { DiskCleanupDialog } from '@/features/engine/ui/disk-cleanup-dialog'

function displaySize(bytes?: number) {
  return bytes == null ? MISSING_VALUE : formatBytes(bytes)
}

export function DiskUsage({
  envId,
  usage,
  error,
  loading,
  fullWidth = false,
}: {
  envId: string
  usage?: DockerDiskUsage
  error?: Error | null
  loading?: boolean
  fullWidth?: boolean
}) {
  const { t } = useTranslation()
  const [disk, setDisk] = usePageParam('disk')
  const active = diskCategories.find(({ key }) => disk === key)
  const first = diskCategories.find(({ key }) => usage?.[key].count)
  // The cleanup dialog lives in a portal and its open state is stored in the URL.
  useEffect(() => {
    if (error && active) setDisk('')
  }, [active, error, setDisk])
  return (
    <DashboardCard
      label={t('ui.dashboard.usage')}
      error={error}
      loading={loading && !usage}
      className={fullWidth ? 'xl:col-span-12' : 'xl:col-span-7'}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-baseline gap-2 text-sm font-semibold">
          {t('ui.dashboard.usage')}
          <strong className="text-xs font-medium tabular-nums">{displaySize(usage?.total_bytes)}</strong>
        </h2>
        <div className="flex items-center text-xs tabular-nums">
          <span className="text-chart-3">
            {t('ui.dashboard.reclaimable')} {displaySize(usage?.total_reclaimable_bytes)}
          </span>
          <Button
            size="xs"
            variant="outline"
            className="ml-3"
            disabled={!first}
            onClick={() => first && setDisk(first.key)}
          >
            <Eraser />
            {t('ui.dashboard.clean')}
          </Button>
        </div>
      </div>
      <UsageBreakdown usage={usage} open={setDisk} />
      {!error && (
        <DialogPresence>
          {active && (
            <DiskCleanupDialog
              key={envId}
              envId={envId}
              active={active.key}
              onChange={setDisk}
              onClose={() => setDisk('')}
            />
          )}
        </DialogPresence>
      )}
    </DashboardCard>
  )
}

function UsageBreakdown({ usage, open }: { usage?: DockerDiskUsage; open: (key: string) => void }) {
  const { t } = useTranslation()
  return (
    <>
      <div className="my-4 flex h-2.5 overflow-hidden rounded-full bg-muted">
        {usage &&
          diskCategories.map(({ key, label, color }) => {
            const share = usage.total_bytes ? (usage[key].size_bytes * 100) / usage.total_bytes : 0
            return (
              <span
                key={key}
                className={color + ' transition-opacity hover:opacity-75'}
                style={{ width: share + '%' }}
                title={t(label) + '\n' + formatBytes(usage[key].size_bytes) + ' (' + share.toFixed(1) + '%)'}
              />
            )
          })}
      </div>
      <div className="-mx-4 -mb-4 flex grow flex-col">
        <Table
          aria-label={t('ui.dashboard.usage')}
          containerClassName="grow"
          className="h-full text-right text-xs text-muted-foreground tabular-nums [&_td]:py-2 [&_tr>:first-child]:pl-4 [&_tr>:last-child]:pr-4"
        >
          <TableHeader>
            <TableRow className="border-border/70 hover:bg-transparent">
              <TableHead className="min-w-28 text-left">{t('ui.nav.resources')}</TableHead>
              <TableHead className="w-[20%] min-w-22 text-right">{t('ui.images.colSize')}</TableHead>
              <TableHead className="w-[22%] min-w-26 text-right">{t('ui.dashboard.reclaimable')}</TableHead>
              <TableHead className="w-[14%] min-w-16 text-right">{t('ui.dashboard.count')}</TableHead>
              <TableHead pinned className="w-24 min-w-22 bg-card text-right">
                {t('ui.common.actions')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {diskCategories.map((category) => {
              const { key, label, color } = category
              const item = usage?.[key]
              const hasItems = Boolean(item?.count)
              return (
                <TableRow
                  key={key}
                  className={cn('group border-border/70', hasItems ? 'cursor-pointer' : 'hover:bg-inherit')}
                  onClick={hasItems ? () => open(key) : undefined}
                >
                  <TableCell className="text-left font-medium text-foreground">
                    <span className={'mr-2 inline-block size-2 rounded-full ' + color} />
                    {t(label)}
                  </TableCell>
                  <TableCell>{displaySize(item?.size_bytes)}</TableCell>
                  <TableCell>{displaySize(item?.reclaimable_bytes)}</TableCell>
                  <TableCell>{item?.count ?? MISSING_VALUE}</TableCell>
                  <TableCell pinned className="text-right">
                    <button
                      type="button"
                      aria-label={t(label) + ' · ' + t('ui.common.details')}
                      disabled={!hasItems}
                      onClick={(event) => {
                        event.stopPropagation()
                        open(key)
                      }}
                      className="inline-flex h-6 cursor-pointer items-center justify-end gap-0.5 rounded-sm text-xs font-medium text-muted-foreground transition-colors outline-none group-hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"
                    >
                      {t('ui.common.details')}
                      <ChevronRight
                        aria-hidden
                        className="size-3.5 transition-transform group-hover:translate-x-0.5 group-focus-visible:translate-x-0.5"
                      />
                    </button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </>
  )
}
