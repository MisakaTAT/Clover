import { Table, TableHead, TableHeader, TableBody, TableCell, TableRow } from '@/shared/components/table'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eraser } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { ConfirmDialog, LoadingState } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { cn } from '@/shared/lib/utils'
import { formatBytes } from '@/shared/lib/format'
import { commands, type DockerDiskUsage } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useVolumeTransfers } from '@/features/files/api/use-volume-transfers'
import { usePruneUnusedVolumes, useVolumeCleanup } from '@/features/volumes/api/use-volumes'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

const categories = [
  {
    key: 'images',
    label: 'ui.workspace.tabImages',
    color: 'bg-chart-1',
    method: 'pruneUnusedImages',
    title: 'ui.images.pruneUnusedTitle',
    description: 'ui.images.pruneUnusedDesc',
  },
  {
    key: 'containers',
    label: 'ui.workspace.tabContainers',
    color: 'bg-chart-2',
    method: 'pruneStoppedContainers',
    title: 'ui.containers.pruneTitle',
    description: 'ui.containers.pruneDesc',
  },
  {
    key: 'volumes',
    label: 'ui.workspace.tabVolumes',
    color: 'bg-chart-3',
    title: 'ui.volumes.pruneTitle',
    description: 'ui.volumes.pruneDesc',
  },
  {
    key: 'build_cache',
    label: 'ui.dashboard.cache',
    color: 'bg-chart-4',
    method: 'pruneBuilderCache',
    title: 'ui.images.pruneCacheTitle',
    description: 'ui.images.pruneCacheDesc',
  },
] as const
type Category = (typeof categories)[number]

export function DiskUsage({
  envId,
  usage,
  fullWidth = false,
}: {
  envId: string
  usage?: DockerDiskUsage
  fullWidth?: boolean
}) {
  const { t } = useTranslation()
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-border bg-card p-5',
        fullWidth ? 'xl:col-span-12' : 'xl:col-span-7'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">{t('ui.dashboard.usage')}</h2>
        {usage && (
          <p className="text-xs tabular-nums">
            <strong className="font-semibold">{formatBytes(usage.total_bytes)}</strong>
            <span className="mx-2 text-muted-foreground">·</span>
            <span className="text-chart-3">
              {t('ui.dashboard.reclaimable')} {formatBytes(usage.total_reclaimable_bytes)}
            </span>
          </p>
        )}
      </div>
      {usage ? <UsageBreakdown envId={envId} usage={usage} /> : <LoadingState className="min-h-60" />}
    </section>
  )
}

function UsageBreakdown({ envId, usage }: { envId: string; usage: DockerDiskUsage }) {
  const { t } = useTranslation()
  const [target, setTarget] = useState<Category | null>(null)
  const { pruning, removing } = useVolumeCleanup(envId)
  const transfers = useVolumeTransfers(envId)
  const canPruneVolumes = !transfers.size && !removing.length && !pruning
  const pruneVolumes = usePruneUnusedVolumes(envId)
  const prune = useInvalidatingMutation({
    mutationFn: (category: Exclude<Category, { key: 'volumes' }>) => commands[category.method](envId),
    invalidate: [
      qk.dashboard(envId),
      qk.dockerDiskUsage(envId),
      qk.hostDiskUsage(envId),
      qk.images(envId),
      qk.volumes(envId),
      qk.containers(envId),
      qk.topology(envId),
    ],
    onSuccess: (result) => toast.success(t('ui.dashboard.reclaimed', { size: result.reclaimed })),
  })
  return (
    <>
      <div className="my-4 flex h-2.5 overflow-hidden rounded-full bg-muted">
        {categories.map(({ key, label, color }) => {
          const share = usage.total_bytes ? (usage[key].size_bytes * 100) / usage.total_bytes : 0
          return (
            <span
              key={key}
              className={color + ' transition-opacity hover:opacity-75'}
              style={{ width: share + '%' }}
              title={t(label) + ' · ' + formatBytes(usage[key].size_bytes) + ' · ' + share.toFixed(1) + '%'}
            />
          )
        })}
      </div>
      <Table
        aria-label={t('ui.dashboard.usage')}
        className="text-right text-xs text-muted-foreground tabular-nums [&_tr>:first-child]:pl-0 [&_tr>:last-child]:pr-0"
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
          {categories.map((category) => {
            const { key, label, color, title } = category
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
                    variant="outline"
                    size="xs"
                    title={t(title)}
                    aria-label={t(title)}
                    disabled={prune.isPending || pruning || !c.count || (key === 'volumes' && !canPruneVolumes)}
                    onClick={() => setTarget(category)}
                  >
                    <Eraser />
                    {t('ui.dashboard.clean')}
                  </Button>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      <DialogPresence>
        {target && (
          <ConfirmDialog
            open
            destructive
            title={t(target.title)}
            description={t(target.description)}
            confirmText={t('ui.dashboard.clean')}
            onOpenChange={(open) => {
              if (!open) setTarget(null)
            }}
            onConfirm={() => {
              if (target.key === 'volumes') {
                if (canPruneVolumes) pruneVolumes.mutate()
              } else prune.mutate(target)
            }}
          />
        )}
      </DialogPresence>
    </>
  )
}
