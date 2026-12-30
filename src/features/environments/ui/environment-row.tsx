import { MISSING_VALUE } from '@/shared/lib/format'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, Loader2, Pencil, Star, Terminal, Trash2, Zap } from 'lucide-react'
import { ContainerIcon } from '@/shared/lib/resource-icons'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { useTestEnvironmentConnection } from '@/features/environments/api/use-environments'
import { environmentAddress } from '@/features/environments/model/environment-display'
import type { Environment } from '@/features/environments/model/environment-schema'
import { EnvironmentStatus, EnvironmentType } from '@/features/environments/ui/environment-status'
import { HostOsIcon } from '@/features/environments/ui/host-os-icon'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'

export function EnvironmentRow({
  env,
  isDefault,
  onToggleDefault,
  deleting,
  onOpen,
  onOpenTerminal,
  onEdit,
  onDelete,
}: {
  env: Environment
  isDefault: boolean
  onToggleDefault: () => void
  deleting: boolean
  onOpen: () => void
  onOpenTerminal: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const test = useTestEnvironmentConnection()
  const { active, health } = useEnvironmentContext()
  const rawAddress = environmentAddress(env)
  const address = rawAddress || t('ui.env.autoSocket')
  const current = active?.id === env.id
  const status = health.get(env.id)
  const hostOs = status?.hostOs ?? env.host_os

  return (
    <article
      aria-label={env.name}
      aria-current={current ? 'true' : undefined}
      onClick={(event) => {
        if ((event.target as Element).closest('button')) return
        const selection = window.getSelection()
        if (selection?.toString() && selection.containsNode(event.currentTarget, true)) return
        onOpen()
      }}
      className={cn(
        'group grid min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 py-3.5 transition-colors hover:bg-muted/40 @4xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_9rem_6rem_15.5rem] @4xl:gap-x-5',
        current && 'bg-primary/[0.035] hover:bg-primary/[0.06]'
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          title={hostOs?.name}
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-lg',
            current ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
          )}
        >
          <HostOsIcon os={hostOs} connectionKind={env.connection.kind} className="size-4.5" />
        </span>
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-sm font-semibold transition-colors group-hover:text-primary" title={env.name}>
              {env.name}
            </h2>
            <EnvironmentType environment={env} />
            {current && (
              <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-2xs font-medium text-primary">
                {t('ui.env.current')}
              </span>
            )}
          </div>
          <p
            className={cn('truncate text-xs text-muted-foreground select-text', rawAddress && 'font-mono')}
            title={address}
          >
            {address}
          </p>
        </div>
      </div>
      <div
        className="col-span-full row-start-2 flex min-w-0 items-center gap-1.5 empty:hidden @4xl:col-auto @4xl:row-auto @4xl:empty:flex"
        title={env.tags.join(', ')}
      >
        {env.tags.slice(0, 3).map((tag) => (
          <span key={tag} className="truncate rounded-md bg-muted/80 px-2 py-1 text-xs text-muted-foreground">
            {tag}
          </span>
        ))}
        {env.tags.length > 3 && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">+{env.tags.length - 3}</span>
        )}
      </div>
      <div
        className="col-start-1 flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums @4xl:col-auto"
        title={t('ui.env.containerCounts')}
      >
        <ContainerIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="sr-only">{t('ui.env.containerCounts')}</span>
        <span className="hidden @sm:inline" aria-hidden>
          {t('ui.workspace.tabContainers')}
        </span>
        <span className="font-medium text-foreground">{status?.counts ?? MISSING_VALUE}</span>
      </div>
      <div className="col-start-2 row-start-1 justify-self-end @4xl:col-auto @4xl:row-auto @4xl:justify-self-start">
        <EnvironmentStatus environment={env} />
      </div>
      <div className="flex items-center justify-end gap-0.5">
        {canOpenSection('terminal', env) && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground"
            title={t('ui.workspace.tabTerminal')}
            aria-label={t('ui.workspace.tabTerminal')}
            onClick={onOpenTerminal}
          >
            <Terminal className="size-3.5" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-yellow-500 aria-pressed:text-yellow-500"
          aria-label={t('ui.env.makeDefault')}
          aria-pressed={isDefault}
          title={t(isDefault ? 'ui.env.clearDefault' : 'ui.env.makeDefault')}
          onClick={onToggleDefault}
        >
          <Star className="size-3.5 group-aria-pressed/button:fill-current motion-safe:transition-[fill]" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground"
          aria-label={t('ui.environmentDialog.testConnection')}
          title={t('ui.environmentDialog.testConnection')}
          disabled={test.isPending}
          onClick={() => test.mutate({ source: 'saved', id: env.id })}
        >
          {test.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Zap className="size-3.5" />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground"
          aria-label={t('ui.common.edit')}
          title={t('ui.common.edit')}
          onClick={onEdit}
        >
          <Pencil className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-destructive"
          aria-label={t('ui.common.delete')}
          title={t('ui.common.delete')}
          disabled={deleting}
          onClick={onDelete}
        >
          <Trash2 className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-2 gap-1.5"
          aria-label={t('ui.env.open')}
          onClick={onOpen}
        >
          {t('ui.env.open')}
          <ArrowUpRight />
        </Button>
      </div>
    </article>
  )
}
