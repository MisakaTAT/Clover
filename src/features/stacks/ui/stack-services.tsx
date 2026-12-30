import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleArrowUp,
  Ellipsis,
  FileText,
  Layers,
  Play,
  RotateCw,
  Square,
  Terminal,
} from 'lucide-react'
import type { useContainerAction } from '@/features/containers/api/use-containers'
import { useInlineStats } from '@/features/containers/api/use-inline-stats'
import { useRestartCounts } from '@/features/containers/api/use-restart-counts'
import {
  containerHealthOrder,
  isActiveContainer,
  parseContainerHealth,
} from '@/features/containers/lib/container-state'
import { stackImages, type StackUpdates } from '@/features/stacks/api/use-stack-updates'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import {
  StackServicesContext,
  StackServicesRestartsContext,
  StackServicesStatsContext,
  type StackServiceRow,
  type StackServicesContextValue,
} from '@/features/stacks/ui/use-stack-services-table'
import { qk } from '@/shared/api/query-keys'
import { ToolbarButton } from '@/shared/components'
import { ColumnSettings, DataTable, type TableControls } from '@/shared/components/data-table'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Input } from '@/shared/ui/input'
import type { Container, StackDetail } from '@/types/app-bindings'

function worstHealthContainer(containers: Container[]) {
  let worst: Container | undefined
  let worstOrder = Infinity
  for (const c of containers) {
    const h = parseContainerHealth(c.status)
    if (h === 'none') continue
    const order = containerHealthOrder[h]
    if (order < worstOrder) {
      worstOrder = order
      worst = c
    }
  }
  return worst
}

function buildRows(detail: StackDetail, updates: StackUpdates, expanded: ReadonlyMap<string, boolean>) {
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
  const entries = Array.from(groups, ([name, all]) => ({ name, all }))
  for (const container of unassigned) entries.push({ name: '', all: [container] })
  const groupNames = entries.filter((entry) => Boolean(entry.name) && entry.all.length > 0).map((entry) => entry.name)
  const hasGroups = groupNames.length > 0
  const serviceCount = groups.size
  const rows: StackServiceRow[] = []

  for (const { name, all } of entries) {
    const { localOnly } = stackImages(all, updates)
    if (all.length === 0) {
      rows.push({ kind: 'empty', id: `empty:${name}`, name })
      continue
    }
    if (!name) {
      rows.push({
        kind: 'container',
        id: all[0].id,
        container: all[0],
        indent: hasGroups,
        isChild: false,
        localOnly,
      })
      continue
    }
    const open = expanded.get(name) ?? true
    const sharedImages = [...new Set(all.map((c) => c.image).filter(Boolean))]
    rows.push({
      kind: 'group',
      id: `group:${name}`,
      name,
      all,
      open,
      image: sharedImages.length === 1 ? sharedImages[0] : '',
      ports: [
        ...new Set(
          all
            .flatMap((c) => c.ports.split(','))
            .map((p) => p.trim())
            .filter(Boolean)
        ),
      ].join(', '),
      ips: [...new Set(all.map((c) => c.ip).filter((ip): ip is string => Boolean(ip)))],
      volumes: [...new Set(all.flatMap((c) => c.volumes))],
      networks: [...new Set(all.flatMap((c) => c.networks ?? []))],
      worstHealth: worstHealthContainer(all),
      localOnly,
    })
    if (open) {
      for (const container of all) {
        rows.push({ kind: 'container', id: container.id, container, indent: true, isChild: true, localOnly: false })
      }
    }
  }
  return { rows, hasGroups, groupNames, serviceCount }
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
  controls,
  action,
  run,
  updates,
  onUpdate,
  composeBusy,
  busy,
  active,
}: {
  detail: StackDetail
  controls: TableControls<StackServiceRow>
  action: ReturnType<typeof useContainerAction>
  updates: StackUpdates
  onUpdate: (service: string) => void
  run: ReturnType<typeof useStackOperation>['run']
  composeBusy: boolean
  busy: boolean
  active: boolean
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const qc = useQueryClient()
  const params = usePageParams()
  const [expanded, setExpanded] = useState(new Map<string, boolean>())
  const [scaling, setScaling] = useState('')
  const [replicas, setReplicas] = useState('1')
  const count = Number(replicas)
  const valid = replicas !== '' && Number.isInteger(count) && count >= 0 && count <= 50
  const filters = useMemo(() => {
    const next = new URLSearchParams(params)
    next.set('tab', 'overview')
    return next
  }, [params])
  const { environment_id: envId, id, status } = detail.summary
  const path = environmentPath(envId, 'stacks', id)
  const emptyLabel = status === 'unknown' ? 'ui.stacks.unknown' : 'ui.stacks.noContainer'
  const { rows, hasGroups, groupNames, serviceCount } = useMemo(
    () => buildRows(detail, updates, expanded),
    [detail, updates, expanded]
  )
  const totalContainers = detail.containers.length
  const runningContainers = detail.containers.filter((c) => c.state === 'running').length
  const anyExpanded = groupNames.some((name) => expanded.get(name) ?? true)
  const { visibility } = controls.view
  const inline = Boolean(visibility.cpu || visibility.ram || visibility.netIo || visibility.diskIo)
  const containerIds = useMemo(() => detail.containers.map((c) => c.id), [detail.containers])
  const restartCounts = useRestartCounts(
    envId,
    detail.containers,
    containerIds,
    active && visibility.restarts !== false
  )
  const stats = useInlineStats(envId, detail.containers, containerIds, active && inline)

  const contextValue = useMemo<StackServicesContextValue>(() => {
    function serviceMenuItems(name: string, total: number, localOnly: boolean) {
      if (!name || !detail.services.includes(name) || !detail.summary.editable) return null
      return (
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
    }

    return {
      status,
      emptyLabel,
      hasGroups,
      toggleGroup: (name) =>
        setExpanded((prev) => {
          const next = new Map(prev)
          next.set(name, !(next.get(name) ?? true))
          return next
        }),
      openContainer: (containerId, subTab) => {
        const target = linkedDetailPath(envId, 'containers', containerId, path, filters)
        navigate(subTab ? `${target}&tab=${subTab}` : target)
      },
      renderRowActions: (row) => {
        if (row.kind === 'group' || row.kind === 'empty') {
          const total = row.kind === 'group' ? row.all.length : 0
          const localOnly = row.kind === 'group' ? row.localOnly : false
          const items = serviceMenuItems(row.name, total, localOnly)
          return (
            <div className="flex items-center justify-end" role="group" aria-label={row.name}>
              {items && <RowMenu disabled={busy}>{items}</RowMenu>}
            </div>
          )
        }
        const c = row.container
        const stop = isActiveContainer(c.state)
        const primaryAction = c.state === 'paused' ? 'unpause' : stop ? 'stop' : 'start'
        const target = linkedDetailPath(envId, 'containers', c.id, path, filters)
        const mutate = (command: 'start' | 'stop' | 'restart' | 'unpause') =>
          action.mutate(
            { action: command, containerId: c.id },
            { onSuccess: () => void qc.invalidateQueries({ queryKey: qk.stacks(envId) }) }
          )
        return (
          <div className="flex items-center justify-end gap-0.5" role="group" aria-label={c.name}>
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
            </RowMenu>
          </div>
        )
      },
    }
  }, [
    action,
    busy,
    composeBusy,
    detail.services,
    detail.summary,
    emptyLabel,
    envId,
    filters,
    hasGroups,
    navigate,
    onUpdate,
    path,
    qc,
    run,
    status,
    t,
  ])

  return (
    <>
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-surface-subtle/40 px-4">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            {serviceCount > 0 && <span>{t('ui.stacks.serviceCount', { count: serviceCount })}</span>}
            {serviceCount > 0 && (
              <span aria-hidden className="text-border">
                ·
              </span>
            )}
            {status === 'unknown' ? (
              <span>{t('ui.stacks.unknown')}</span>
            ) : totalContainers > 0 ? (
              <span>{t('ui.containers.runningStats', { running: runningContainers, total: totalContainers })}</span>
            ) : (
              <span>{t('ui.stacks.noContainer')}</span>
            )}
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {groupNames.length > 0 && (
              <ToolbarButton
                iconOnly
                size="icon-sm"
                icon={anyExpanded ? ChevronsDownUp : ChevronsUpDown}
                label={t(anyExpanded ? 'ui.workbench.foldAll' : 'ui.workbench.unfoldAll')}
                onClick={() => setExpanded(new Map(groupNames.map((name) => [name, !anyExpanded])))}
              />
            )}
            <ToolbarButton
              iconOnly
              size="icon-sm"
              icon={Activity}
              label={t('ui.workbench.inline')}
              aria-pressed={inline}
              className="aria-pressed:text-primary"
              onClick={() =>
                controls.view.update({
                  visibility: {
                    ...visibility,
                    cpu: !inline,
                    ram: !inline,
                    netIo: !inline,
                    diskIo: !inline,
                  },
                })
              }
            />
            <ColumnSettings size="icon-sm" {...controls} />
          </div>
        </div>
        <StackServicesContext value={contextValue}>
          <StackServicesStatsContext value={stats}>
            <StackServicesRestartsContext value={restartCounts}>
              <DataTable<StackServiceRow>
                label={t('ui.stacks.tabOverview')}
                className="min-h-0 flex-1"
                rowHeight={56}
                {...controls}
                data={rows}
                getRowId={(row) => row.id}
                empty={{ illustration: 'search', title: t(emptyLabel) }}
              />
            </StackServicesRestartsContext>
          </StackServicesStatsContext>
        </StackServicesContext>
      </section>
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
    </>
  )
}
