import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQueryClient } from '@tanstack/react-query'
import { CircleArrowUp, FileText, Layers, Play, RotateCw, Square } from 'lucide-react'
import type { useContainerAction } from '@/features/containers/api/use-containers'
import { isActiveContainer } from '@/features/containers/lib/container-state'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { StackServicePorts } from '@/features/stacks/ui/stack-ports'
import { qk } from '@/shared/api/query-keys'
import { environmentPath } from '@/shared/lib/app-router'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { stackImages, type StackUpdates } from '@/features/stacks/api/use-stack-updates'
import { EmptyState, ToneBadge, ToolbarSearch, ToolbarButton } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { ButtonGroup } from '@/shared/ui/button-group'
import type { StackDetail } from '@/types/app-bindings'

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
  const groups = new Map<string, StackDetail['containers']>(detail.services.map((name) => [name, []]))
  for (const container of detail.containers) {
    const name = detail.container_services[container.id] ?? ''
    const group = groups.get(name)
    if (group) group.push(container)
    else groups.set(name, [container])
  }
  function serviceSummary(containers: StackDetail['containers']) {
    if (status === 'unknown') return t('ui.stacks.unknown')
    const total = containers.length
    if (!total) return t('ui.stacks.empty')
    if (total === 1) return null
    const running = containers.reduce((count, c) => count + Number(c.state === 'running'), 0)
    if (running === total) return t('ui.table.containers_other', { count: total })
    return `${running}/${total} ${t('ui.stacks.running')}`
  }

  const query = search.trim().toLowerCase()
  const visible = Array.from(groups).flatMap(([name, all]) => {
    const matchesService = name.toLowerCase().includes(query)
    const containers = matchesService
      ? all
      : all.filter((c) => [c.name, c.image, c.id, c.ports].some((value) => value.toLowerCase().includes(query)))
    if (!matchesService && !containers.length) return []
    return [{ name, containers, summary: serviceSummary(all), localOnly: stackImages(all, updates).localOnly }]
  })
  return (
    <div className="space-y-3 text-sm">
      <ToolbarSearch value={search} onChange={setSearch} placeholder={t('ui.stacks.searchServices')} />
      {!visible.length && <EmptyState compact illustration="search" title={t('ui.common.noMatch')} />}
      {visible.map(({ name, containers, summary, localOnly }) => (
        <section key={name} className="divide-y overflow-hidden rounded-lg border bg-card">
          <header className="flex items-center gap-3 bg-muted/40 px-3 py-2">
            <h3 className="truncate font-semibold" title={name}>
              {name || t('ui.workspace.tabContainers')}
            </h3>
            {summary && <span className="shrink-0 text-xs text-muted-foreground">{summary}</span>}
            {localOnly && <ToneBadge tone="warning">{t('ui.images.pending')}</ToneBadge>}
            {detail.services.includes(name) && (
              <ButtonGroup aria-label={name} className="ml-auto">
                <ToolbarButton
                  iconOnly
                  size="icon-sm"
                  icon={CircleArrowUp}
                  label={t(localOnly ? 'ui.images.apply' : 'ui.stacks.updateService')}
                  disabled={composeBusy}
                  onClick={() => onUpdate(name)}
                />
                <ToolbarButton
                  iconOnly
                  size="icon-sm"
                  icon={RotateCw}
                  label={t('ui.containers.restart')}
                  disabled={composeBusy}
                  onClick={() => void run(detail.summary, { kind: 'restart', service: name })}
                />
                <ToolbarButton
                  iconOnly
                  size="icon-sm"
                  icon={Layers}
                  label={t('ui.stacks.scale')}
                  disabled={composeBusy}
                  onClick={() => {
                    setScaling(name)
                    setReplicas(String(groups.get(name)?.length || 1))
                  }}
                />
              </ButtonGroup>
            )}
          </header>
          {containers.map((c) => {
            const stop = isActiveContainer(c.state)
            const target = linkedDetailPath(envId, 'containers', c.id, path, filters)
            const mutate = (command: 'start' | 'stop' | 'restart') =>
              action.mutate(
                { action: command, containerId: c.id },
                { onSuccess: () => void qc.invalidateQueries({ queryKey: qk.stacks(envId) }) }
              )
            return (
              <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2">
                <div className="flex min-w-0 flex-1 basis-44 items-center gap-2">
                  <button
                    className="truncate font-medium text-primary hover:underline"
                    title={c.name}
                    onClick={() => navigate(target)}
                  >
                    {c.name}
                  </button>
                  <ContainerStateBadge state={c.state} plain />
                </div>
                <code className="flex-1 basis-36 truncate text-xs text-muted-foreground" title={c.image}>
                  {c.image}
                </code>
                <ButtonGroup aria-label={c.name} className="ml-auto">
                  <ToolbarButton
                    iconOnly
                    size="icon-sm"
                    icon={FileText}
                    label={t('ui.containers.logs')}
                    onClick={() => navigate(target + '&tab=logs')}
                  />
                  <ToolbarButton
                    iconOnly
                    size="icon-sm"
                    icon={stop ? Square : Play}
                    label={t(stop ? 'ui.containers.stop' : 'ui.containers.start')}
                    disabled={busy || (!stop && c.state !== 'exited' && c.state !== 'created')}
                    onClick={() => mutate(stop ? 'stop' : 'start')}
                  />
                  <ToolbarButton
                    iconOnly
                    size="icon-sm"
                    icon={RotateCw}
                    label={t('ui.containers.restart')}
                    disabled={busy || c.state === 'removing' || c.state === 'dead'}
                    onClick={() => mutate('restart')}
                  />
                </ButtonGroup>
                {c.ports && <StackServicePorts ports={c.ports} />}
              </div>
            )
          })}
        </section>
      ))}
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
