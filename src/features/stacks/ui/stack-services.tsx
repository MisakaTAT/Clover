import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight, CircleArrowUp, Ellipsis, FileText, Layers, Play, RotateCw, Square } from 'lucide-react'
import type { useContainerAction } from '@/features/containers/api/use-containers'
import { isActiveContainer } from '@/features/containers/lib/container-state'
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
import type { Container, StackDetail } from '@/types/app-bindings'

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
}: {
  detail: StackDetail
  action: ReturnType<typeof useContainerAction>
  updates: StackUpdates
  onUpdate: (service: string) => void
  run: ReturnType<typeof useStackOperation>['run']
  composeBusy: boolean
  busy: boolean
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
  filters.set('tab', 'services')
  if (search) filters.set('q', search)
  else filters.delete('q')
  const { environment_id: envId, id, status } = detail.summary
  const path = environmentPath(envId, 'stacks', id)
  const query = search.trim().toLowerCase()
  const visible = visibleServices(detail, query)
  const emptyLabel = status === 'unknown' ? 'ui.stacks.unknown' : 'ui.stacks.noContainer'
  const unknown = <StatusLabel tone="warning">{t('ui.stacks.unknown')}</StatusLabel>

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

  function containerRow(c: Container, service?: string, serviceItems?: ReactNode, pending?: ReactNode) {
    const stop = isActiveContainer(c.state)
    const primaryAction = c.state === 'paused' ? 'unpause' : stop ? 'stop' : 'start'
    const target = linkedDetailPath(envId, 'containers', c.id, path, filters)
    const mutate = (command: 'start' | 'stop' | 'restart' | 'unpause') =>
      action.mutate(
        { action: command, containerId: c.id },
        { onSuccess: () => void qc.invalidateQueries({ queryKey: qk.stacks(envId) }) }
      )
    return (
      <div key={c.id} className="flex items-center gap-3 px-3 py-2 hover:bg-muted/30">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">
            {service && service !== c.name && (
              <span className="max-w-1/3 truncate font-semibold" title={service}>
                {service}
              </span>
            )}
            <button
              className="truncate font-medium text-primary hover:underline"
              title={c.name}
              onClick={() => navigate(target)}
            >
              {c.name}
            </button>
            {stateUnavailable(c) ? unknown : <ContainerStateBadge state={c.state} plain />}
          </div>
          <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
            <code className="truncate text-xs text-muted-foreground" title={c.image}>
              {c.image}
            </code>
            {pending}
          </div>
          {c.ports && <StackServicePorts ports={c.ports} />}
        </div>
        <div className="flex shrink-0 items-center gap-1" role="group" aria-label={c.name}>
          <ToolbarButton
            iconOnly
            variant="ghost"
            size="icon-sm"
            icon={FileText}
            label={t('ui.containers.logs')}
            onClick={() => navigate(target + '&tab=logs')}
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
    const serviceItems = detail.services.includes(name) && (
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
    if (total === 1) return containerRow(all[0], name, serviceItems, pending)

    const open = expanded.get(name) ?? !!query
    return (
      <section key={'service-' + name} aria-label={name}>
        <div className="flex items-center gap-2 px-3 py-2 hover:bg-muted/30">
          {total ? (
            <button
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              aria-expanded={open}
              onClick={() => setExpanded(new Map(expanded).set(name, !open))}
            >
              <ChevronRight className={open ? 'size-4 shrink-0 rotate-90' : 'size-4 shrink-0'} />
              <span className="truncate font-semibold" title={name}>
                {name}
              </span>
              {replicaStatus(all)}
              {pending}
            </button>
          ) : (
            <>
              <span className="truncate font-semibold" title={name}>
                {name}
              </span>
              <StatusLabel tone={status === 'unknown' ? 'warning' : 'muted'}>{t(emptyLabel)}</StatusLabel>
            </>
          )}
          {serviceItems && (
            <div className="ml-auto" role="group" aria-label={name}>
              <RowMenu disabled={composeBusy}>{serviceItems}</RowMenu>
            </div>
          )}
        </div>
        {total > 1 && open && (
          <div className="divide-y border-t bg-muted/20 pl-6">
            {containers.map((container) => containerRow(container))}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="space-y-3 text-sm">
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
        <div className="divide-y overflow-hidden rounded-lg border bg-card">{visible.map(serviceRow)}</div>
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
              <Button type="button" variant="outline" onClick={() => setScaling('')}>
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
