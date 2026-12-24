import { Table, TableHead, TableHeader, TableBody, TableCell, TableRow } from '@/shared/components/table'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { usePageParam } from '@/shared/hooks/use-page-params'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Eraser } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { LoadingState } from '@/shared/components'
import { getErrorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import { formatBytes } from '@/shared/lib/format'
import type { DockerDiskUsage } from '@/types/app-bindings'
import { diskCategories } from '@/features/engine/model/disk-cleanup'
import { DiskCleanupDialog } from '@/features/engine/ui/disk-cleanup-dialog'

export function DiskUsage({
  envId,
  usage,
  error,
  retry,
  fullWidth = false,
}: {
  envId: string
  usage?: DockerDiskUsage
  error?: Error | null
  retry?: () => void
  fullWidth?: boolean
}) {
  const { t } = useTranslation()
  const [disk, setDisk] = usePageParam('disk')
  const active = diskCategories.find(({ key }) => disk === key)
  const first = diskCategories.find(({ key }) => usage?.[key].count)
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-border bg-card p-5',
        fullWidth ? 'xl:col-span-12' : 'xl:col-span-7'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="flex items-baseline gap-2 text-sm font-semibold">
          {t('ui.dashboard.usage')}
          {usage && <strong className="text-xs font-medium tabular-nums">{formatBytes(usage.total_bytes)}</strong>}
        </h2>
        {usage && (
          <div className="flex items-center text-xs tabular-nums">
            <span className="text-chart-3">
              {t('ui.dashboard.reclaimable')} {formatBytes(usage.total_reclaimable_bytes)}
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
        )}
      </div>
      {error && (
        <div role="alert" className="flex flex-1 items-center justify-center gap-3 pt-3 text-xs text-destructive">
          <span className="break-all">{getErrorMessage(error)}</span>
          <Button size="xs" variant="outline" onClick={() => retry?.()}>
            {t('ui.common.retry')}
          </Button>
        </div>
      )}
      {usage ? <UsageBreakdown usage={usage} open={setDisk} /> : !error && <LoadingState className="min-h-60" />}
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
    </section>
  )
}

function UsageBreakdown({ usage, open }: { usage: DockerDiskUsage; open: (key: string) => void }) {
  const { t } = useTranslation()
  return (
    <>
      <div className="my-4 flex h-2.5 overflow-hidden rounded-full bg-muted">
        {diskCategories.map(({ key, label, color }) => {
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
      <Table
        aria-label={t('ui.dashboard.usage')}
        containerClassName="grow"
        className="h-full text-right text-xs text-muted-foreground tabular-nums [&_td]:py-1.5 [&_tr>:first-child]:pl-0 [&_tr>:last-child]:pr-0"
      >
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-28 text-left">{t('ui.nav.resources')}</TableHead>
            <TableHead className="w-[20%] min-w-22 text-right">{t('ui.images.colSize')}</TableHead>
            <TableHead className="w-[22%] min-w-26 text-right">{t('ui.dashboard.reclaimable')}</TableHead>
            <TableHead className="w-[14%] min-w-16 text-right">{t('ui.dashboard.count')}</TableHead>
            <TableHead pinned className="w-22 min-w-20 bg-card text-right">
              {t('ui.common.actions')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {diskCategories.map((category) => {
            const { key, label, color } = category
            const c = usage[key]
            return (
              <TableRow key={key} className="border-border/70">
                <TableCell className="text-left font-medium text-foreground">
                  <span className={'mr-2 inline-block size-2 rounded-full ' + color} />
                  {t(label)}
                </TableCell>
                <TableCell>{formatBytes(c.size_bytes)}</TableCell>
                <TableCell>{formatBytes(c.reclaimable_bytes)}</TableCell>
                <TableCell>{c.count}</TableCell>
                <TableCell pinned className="text-right">
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-label={t(label) + ' · ' + t('ui.common.details')}
                    disabled={!c.count}
                    onClick={() => open(key)}
                  >
                    {t('ui.common.details')}
                    <ChevronRight />
                  </Button>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </>
  )
}
