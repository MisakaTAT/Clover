import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQueryClient } from '@tanstack/react-query'
import {
  ChevronRight,
  CircleArrowUp,
  Ellipsis,
  FileText,
  HeartCrack,
  HeartPulse,
  Layers,
  Loader2,
  Play,
  RotateCw,
  Square,
  Terminal,
} from 'lucide-react'
import type { useContainerAction } from '@/features/containers/api/use-containers'
import { isActiveContainer, parseContainerHealth } from '@/features/containers/lib/container-state'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { StackServicePorts } from '@/features/stacks/ui/stack-ports'
import { qk } from '@/shared/api/query-keys'
import { environmentPath } from '@/shared/lib/app-router'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { stackImages, type StackUpdates } from '@/features/stacks/api/use-stack-updates'
import { deploymentBadges } from '@/features/images/lib/image-updates'
import { EmptyState, StatusLabel, ToneBadge, ToolbarSearch, ToolbarButton } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { formatMetric, MISSING_VALUE } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import type { Container, ContainerInlineStats, StackDetail } from '@/types/app-bindings'

function visibleServices(detail: StackDetail, query: string) {
  const groups = new Map<string, Container[]>(detail.services.map((name) => [name, []]))
  const unassigned: Container[] = []
  for (const container of detail.containers) {
    const name = detail.container_services[container.id]
    if (!name) {
      unassigned.push(container)
      continue
    }
    const group = groups.get(name)
    if (group) group.push(container)
    else groups.set(name, [container])
  }
  const rows = Array.from(groups, ([name, all]) => ({ name, all }))
  for (const container of unassigned) rows.push({ name: '', all: [container] })
  return rows.flatMap(({ name, all }) => {
    const matchesService = name.toLowerCase().includes(query)
    const containers = matchesService
      ? all
      : all.filter((c) => [c.name, c.image, c.id, c.ports].some((value) => value.toLowerCase().includes(query)))
    if (!matchesService && !containers.length) return []
    return [{ name, all, containers }]
  })
}

function RowMenu({ disabled, children }: { disabled: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <ToolbarButton iconOnly variant="ghost" size="icon-sm" icon={Ellipsis} label={t('ui.common.moreActions')} />
        }
      />
      <DropdownMenuContent align="end" className="w-max min-w-40">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function StackServices({
  detail,
  action,
  run,
  updates,
  onUpdate,
  composeBusy,
  busy,
  stats,
  restartCounts,
  showLiveStats = false,
}: {
  detail: StackDetail
  action: ReturnType<typeof useContainerAction>
  updates: StackUpdates
  onUpdate: (service: string) => void
  run: ReturnType<typeof useStackOperation>['run']
  composeBusy: boolean
  busy: boolean
  stats?: ReadonlyMap<string, ContainerInlineStats>
  restartCounts?: ReadonlyMap<string, number>
  showLiveStats?: boolean
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const qc = useQueryClient()
  const params = usePageParams()
  const [search, setSearch] = useState(params.get('q') ?? '')
  const [expanded, setExpanded] = useState(new Map<string, boolean>())
  const [scaling, setScaling] = useState('')
  const [replicas, setReplicas] = useState('1')
  const count = Number(replicas)
  const valid = replicas !== '' && Number.isInteger(count) && count >= 0 && count <= 50
  const filters = new URLSearchParams(params)
  filters.set('tab', 'overview')
  if (search) filters.set('q', search)
  else filters.delete('q')
  const { environment_id: envId, id, status } = detail.summary
  const path = environmentPath(envId, 'stacks', id)
  const query = search.trim().toLowerCase()
  const visible = visibleServices(detail, query)
  const hasGroups = visible.some((row) => row.all.length > 1)
  const emptyLabel = status === 'unknown' ? 'ui.stacks.unknown' : 'ui.stacks.noContainer'
  const unknown = <StatusLabel tone="warning">{t('ui.stacks.unknown')}</StatusLabel>

  const gridCols = showLiveStats
    ? '@4xl:grid @4xl:grid-cols-[minmax(0,1.3fr)_8rem_4.5rem_7.5rem_minmax(0,1.1fr)_minmax(8rem,10.5rem)_6.25rem] @4xl:gap-x-3 @4xl:gap-y-0'
    : '@3xl:grid @3xl:grid-cols-[minmax(0,1.35fr)_8.5rem_4.5rem_minmax(0,1.15fr)_minmax(8.5rem,11rem)_6.25rem] @3xl:gap-x-4 @3xl:gap-y-0'

  const rowLayout = `flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 transition-colors hover:bg-muted/30 ${gridCols}`

  function stateUnavailable(c: Container) {
    return status === 'unknown' || !c.state || c.state === 'unknown'
  }

  function replicaStatus(all: Container[]) {
    if (all.some(stateUnavailable)) return unknown
    const total = all.length
    const running = all.filter((c) => c.state === 'running').length
    return (
      <StatusLabel tone={running === total ? 'success' : running ? 'warning' : 'muted'}>
        {t('ui.stacks.runningReplicas', { running, total })}
      </StatusLabel>
    )
  }

  function containerRow(c: Container, service?: string, serviceItems?: ReactNode, pending?: ReactNode, indent = false) {
    const stop = isActiveContainer(c.state)
    const primaryAction = c.state === 'paused' ? 'unpause' : stop ? 'stop' : 'start'
    const target = linkedDetailPath(envId, 'containers', c.id, path, filters)
    const health = parseContainerHealth(c.status)
    const restarts = restartCounts?.get(c.id)
    const metric = stats?.get(c.id)
    const mutate = (command: 'start' | 'stop' | 'restart' | 'unpause') =>
      action.mutate(
        { action: command, containerId: c.id },
        { onSuccess: () => void qc.invalidateQueries({ queryKey: qk.stacks(envId) }) }
      )
    return (
      <div key={c.id} data-service-row="" className={rowLayout}>
        <div className="flex min-w-0 flex-1 basis-40 items-center gap-2 @3xl:flex-none @3xl:basis-auto">
          {indent && <span className="size-4 shrink-0" aria-hidden />}
          {service && service !== c.name && (
            <span className="max-w-1/2 shrink-0 truncate font-semibold text-foreground" title={service}>
              {service}
            </span>
          )}
          <button
            className="min-w-0 cursor-pointer truncate text-left font-medium text-primary hover:underline"
            title={c.name}
            onClick={() => navigate(target)}
          >
            {c.name}
          </button>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          {stateUnavailable(c) ? unknown : <ContainerStateBadge state={c.state} status={c.status} plain />}
          {health === 'healthy' && (
            <HeartPulse className="size-3.5 shrink-0 text-success-foreground" aria-label={t('ui.containers.healthy')} />
          )}
          {health === 'unhealthy' && (
            <HeartCrack className="size-3.5 shrink-0 text-destructive" aria-label={t('ui.containers.unhealthy')} />
          )}
          {health === 'starting' && (
            <Loader2
              className="size-3.5 shrink-0 animate-spin text-warning-foreground"
              aria-label={t('ui.containers.healthStarting')}
            />
          )}
        </div>
        <div className="text-xs tabular-nums">
          {restarts == null ? (
            <span className="text-muted-foreground">{MISSING_VALUE}</span>
          ) : (
            <span className={restarts > 0 ? 'font-medium text-warning-foreground' : 'text-muted-foreground'}>
              {restarts}
            </span>
          )}
        </div>
        {showLiveStats && (
          <div className="text-xs text-muted-foreground tabular-nums">
            {metric ? (
              <span title={`${formatMetric(metric.cpu_percent, '%')} · ${metric.mem_usage} / ${metric.mem_limit}`}>
                {formatMetric(metric.cpu_percent, '%')} · {metric.mem_usage}
              </span>
            ) : (
              MISSING_VALUE
            )}
          </div>
        )}
        <div className="flex min-w-0 items-center gap-2">
          <code className="truncate text-xs text-muted-foreground" title={c.image}>
            {c.image}
          </code>
          {pending}
        </div>
        <div className="min-w-0">
          <StackServicePorts ports={c.ports} />
        </div>
        <div
          className="ml-auto flex shrink-0 items-center justify-end gap-0.5 @3xl:ml-0"
          role="group"
          aria-label={c.name}
        >
          <ToolbarButton
            iconOnly
            variant="ghost"
            size="icon-sm"
            icon={FileText}
            label={t('ui.containers.logs')}
            onClick={() => navigate(target + '&tab=logs')}
          />
          <ToolbarButton
            iconOnly
            variant="ghost"
            size="icon-sm"
            icon={Terminal}
            disabled={c.state !== 'running'}
            label={t('ui.containers.terminal')}
            onClick={() => navigate(target + '&tab=terminal')}
          />
          <RowMenu disabled={busy}>
            <DropdownMenuItem
              disabled={busy || (!stop && c.state !== 'paused' && c.state !== 'exited' && c.state !== 'created')}
              onClick={() => mutate(primaryAction)}
            >
              {stop ? <Square /> : <Play />}
              {t(`ui.containers.${primaryAction}`)}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy || c.state === 'removing' || c.state === 'dead'}
              onClick={() => mutate('restart')}
            >
              <RotateCw />
              {t('ui.stacks.restartContainer')}
            </DropdownMenuItem>
            {serviceItems && <DropdownMenuSeparator />}
            {serviceItems}
          </RowMenu>
        </div>
      </div>
    )
  }

  function serviceRow({ name, all, containers }: (typeof visible)[number]) {
    const total = all.length
    const { localOnly } = stackImages(all, updates)
    const pending = localOnly && (
      <ToneBadge tone={deploymentBadges.pending.tone} className={deploymentBadges.pending.badgeClass}>
        {t(deploymentBadges.pending.label)}
      </ToneBadge>
    )
    const serviceItems = detail.services.includes(name) && detail.summary.editable && (
      <>
        <DropdownMenuItem disabled={composeBusy} onClick={() => onUpdate(name)}>
          <CircleArrowUp />
          {t(localOnly ? 'ui.images.apply' : 'ui.stacks.updateService')}
        </DropdownMenuItem>
        {(total > 0 || status === 'unknown') && (
          <DropdownMenuItem
            disabled={composeBusy}
            onClick={() => void run(detail.summary, { kind: 'restart', service: name })}
          >
            <RotateCw />
            {t('ui.stacks.restartService')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          disabled={composeBusy}
          onClick={() => {
            setScaling(name)
            setReplicas(String(total || 1))
          }}
        >
          <Layers />
          {t('ui.stacks.scale')}
        </DropdownMenuItem>
      </>
    )
    if (total === 1) return containerRow(all[0], name, serviceItems, pending, hasGroups)

    const open = expanded.get(name) ?? !!query
    const sharedImages = [...new Set(all.map((c) => c.image).filter(Boolean))]
    const groupImage = sharedImages.length === 1 ? sharedImages[0] : ''
    const spanClass = showLiveStats
      ? '@4xl:col-span-6 @4xl:grid @4xl:grid-cols-subgrid @4xl:items-center'
      : '@3xl:col-span-5 @3xl:grid @3xl:grid-cols-subgrid @3xl:items-center'
    return (
      <section key={'service-' + name} aria-label={name}>
        <div className={rowLayout}>
          {total ? (
            <button
              className={`flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-left ${spanClass}`}
              aria-expanded={open}
              onClick={() => setExpanded(new Map(expanded).set(name, !open))}
            >
              <span className="flex min-w-0 items-center gap-2">
                <ChevronRight
                  className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
                />
                <span className="truncate font-semibold text-foreground" title={name}>
                  {name}
                </span>
              </span>
              <span className="flex min-w-0 items-center">{replicaStatus(all)}</span>
              <span className="hidden text-muted-foreground @3xl:inline">-</span>
              {showLiveStats && <span className="hidden text-muted-foreground @4xl:inline">-</span>}
              <span className="flex min-w-0 items-center gap-2">
                {groupImage ? (
                  <code className="truncate text-xs text-muted-foreground" title={groupImage}>
                    {groupImage}
                  </code>
                ) : (
                  <span className="hidden text-muted-foreground @3xl:inline">-</span>
                )}
                {pending}
              </span>
              <span className="hidden @3xl:block" />
            </button>
          ) : (
            <>
              <div className="flex min-w-0 flex-1 basis-40 items-center gap-2 @3xl:flex-none @3xl:basis-auto">
                {hasGroups && <span className="size-4 shrink-0" aria-hidden />}
                <span className="truncate font-semibold text-foreground" title={name}>
                  {name}
                </span>
              </div>
              <div className="flex min-w-0 items-center">
                <StatusLabel tone={status === 'unknown' ? 'warning' : 'muted'}>{t(emptyLabel)}</StatusLabel>
              </div>
              <span className="hidden text-muted-foreground @3xl:inline">-</span>
              {showLiveStats && <span className="hidden text-muted-foreground @4xl:inline">-</span>}
              <span className="hidden text-muted-foreground @3xl:inline">-</span>
              <span className="hidden text-muted-foreground @3xl:inline">-</span>
            </>
          )}
          <div className="ml-auto flex shrink-0 items-center justify-end @3xl:ml-0" role="group" aria-label={name}>
            {serviceItems && <RowMenu disabled={composeBusy}>{serviceItems}</RowMenu>}
          </div>
        </div>
        {total > 1 && open && (
          <div className="divide-y border-t bg-muted/20">
            {containers.map((container) => containerRow(container, undefined, undefined, undefined, true))}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="@container space-y-3 text-xs">
      <ToolbarSearch
        value={search}
        onChange={(value) => {
          setSearch(value)
          setExpanded(new Map())
        }}
        placeholder={t('ui.stacks.searchServices')}
      />
      {!visible.length ? (
        <EmptyState compact illustration="search" title={t(query ? 'ui.common.noMatch' : emptyLabel)} />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div
            className={`hidden h-9 items-center border-b bg-surface-subtle px-3 text-xs font-medium text-muted-foreground ${gridCols}`}
          >
            <span className={cn('truncate', hasGroups && 'pl-6')}>{t('ui.common.name')}</span>
            <span>{t('ui.containers.colState')}</span>
            <span className="truncate">{t('ui.workbench.restarts')}</span>
            {showLiveStats && <span>CPU / RAM</span>}
            <span>{t('ui.containers.colImage')}</span>
            <span>{t('ui.containers.colPorts')}</span>
            <span className="text-right">{t('ui.common.actions')}</span>
          </div>
          <div className="divide-y">{visible.map(serviceRow)}</div>
        </div>
      )}
      {scaling && (
        <StandardDialog
          open
          onOpenChange={() => setScaling('')}
          widthClassName="w-[360px]"
          title={t('ui.stacks.scale') + ' · ' + scaling}
          icon={Layers}
        >
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (valid && !composeBusy && run(detail.summary, { kind: 'scale', service: scaling, replicas: count }))
                setScaling('')
            }}
          >
            <label className="grid gap-2 text-sm">
              {t('ui.stacks.replicas')}
              <Input
                type="number"
                min={0}
                max={50}
                step={1}
                required
                className="tabular-nums"
                value={replicas}
                onChange={(e) => setReplicas(e.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setScaling('')}>
                {t('ui.common.cancel')}
              </Button>
              <Button type="submit" disabled={composeBusy || !valid}>
                {t('ui.common.confirm')}
              </Button>
            </div>
          </form>
        </StandardDialog>
      )}
    </div>
  )
}
