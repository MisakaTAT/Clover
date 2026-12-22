import { DialogPresence } from '@/shared/ui/dialog-presence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eraser } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { ConfirmDialog } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { cn } from '@/shared/lib/utils'
import { formatBytes } from '@/shared/lib/format'
import { commands, type DockerDiskUsage } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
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
    method: 'pruneUnusedVolumes',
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
  usage: DockerDiskUsage
  fullWidth?: boolean
}) {
  const { t } = useTranslation()
  const [target, setTarget] = useState<Category | null>(null)
  const prune = useInvalidatingMutation({
    mutationFn: (category: Category) => commands[category.method](envId),
    invalidate: [qk.dashboard(envId), qk.images(envId), qk.volumes(envId), qk.containers(envId), qk.topology(envId)],
    onSuccess: (result) => toast.success(t('ui.dashboard.reclaimed', { size: result.reclaimed })),
  })
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-border bg-card p-5',
        fullWidth ? 'xl:col-span-12' : 'xl:col-span-7'
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">{t('ui.dashboard.usage')}</h2>
        <p className="text-xs tabular-nums">
          <strong className="font-semibold">{formatBytes(usage.total_bytes)}</strong>
          <span className="mx-2 text-muted-foreground">·</span>
          <span className="text-chart-3">
            {t('ui.dashboard.reclaimable')} {formatBytes(usage.total_reclaimable_bytes)}
          </span>
        </p>
      </div>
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
      <div className="overflow-auto">
        <table className="w-full text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums [&_td]:py-2 [&_td]:pl-3 [&_td:first-child]:pl-0 [&_th]:pb-2 [&_th]:font-medium">
          <thead className="text-muted-foreground">
            <tr>
              <th className="text-left">{t('ui.nav.resources')}</th>
              <th>{t('ui.dashboard.count')}</th>
              <th>{t('ui.images.colSize')}</th>
              <th>{t('ui.dashboard.reclaimable')}</th>
              <th>{t('ui.common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => {
              const { key, label, color, title } = category
              const c = usage[key]
              return (
                <tr key={key} className="border-t border-border/70 hover:bg-muted/30">
                  <td className="text-left font-medium text-foreground">
                    <span className={'mr-2 inline-block size-2 rounded-full ' + color} />
                    {t(label)}
                  </td>
                  <td>{c.count}</td>
                  <td>{formatBytes(c.size_bytes)}</td>
                  <td>{formatBytes(c.reclaimable_bytes)}</td>
                  <td>
                    <Button
                      variant="outline"
                      size="xs"
                      title={t(title)}
                      aria-label={t(title)}
                      disabled={prune.isPending || !c.count}
                      onClick={() => setTarget(category)}
                    >
                      <Eraser />
                      {t('ui.dashboard.clean')}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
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
            onConfirm={() => prune.mutate(target)}
          />
        )}
      </DialogPresence>
    </section>
  )
}
