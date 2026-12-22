import { DialogPresence } from '@/shared/ui/dialog-presence'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useLocation } from 'wouter'
import { usePageParam } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { Checkbox } from '@/shared/ui/checkbox'
import { SpecDialog, type SpecTarget } from '@/features/containers/ui/run-container/spec-dialog'
import { BatchActions } from '@/features/containers/ui/batch-actions'
import { selectedContainers } from '@/features/containers/lib/container-workbench'
import { useInlineStats } from '@/features/containers/api/use-inline-stats'
import { createContext, useContext, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { HeartCrack, HeartPulse, Plus, Eraser, Activity } from 'lucide-react'
import type { Container } from '@/types/app-bindings'
import LogDialog from '@/features/containers/ui/log-dialog'
import StatsDialog from '@/features/containers/ui/stats-dialog'
import ContainerExecDialog from '@/features/containers/ui/container-exec-dialog'
import ResourceInspectDialog from '@/features/resources/ui/resource-inspect-dialog'
import { Button } from '@/shared/ui/button'
import { hasUpdate, useImageUpdates } from '@/features/images/api/use-image-updates'
import {
  ToneBadge,
  ConfirmDialog,
  DataTable,
  PageShell,
  PageToolbar,
  ToolbarButton,
  ToolbarFilters,
  PageContent,
  ToolbarSearch,
  RefreshButton,
  type ColumnDef,
} from '@/shared/components'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { ContainerActionsMenu } from '@/features/containers/ui/container-actions-menu'
import RunContainerDialog from '@/features/containers/ui/run-container/run-container-dialog'
import { ContainerPortsCell } from '@/features/containers/ui/container-ports-cell'
import { isProblemContainer, shouldForceRemoveContainer } from '@/features/containers/lib/container-state'
import {
  useContainerAction,
  useContainers,
  usePruneStoppedContainers,
  type ContainerAction,
} from '@/features/containers/api/use-containers'

// Keep column renderers mounted while selection and live metrics change.
const TableState = createContext<{
  selected: Set<string>
  setSelected: Dispatch<SetStateAction<Set<string>>>
  selectedCount: number
  filtered: Container[]
  stats: ReturnType<typeof useInlineStats>['stats']
} | null>(null)

interface ContainerPanelProps {
  envId: string
}

function getContainerHealth(status: string): 'healthy' | 'unhealthy' | 'unknown' {
  const s = status.toLowerCase()
  if (s.includes('(healthy)')) return 'healthy'
  if (s.includes('(unhealthy)')) return 'unhealthy'
  return 'unknown'
}

type ContainerStateFilter = 'all' | 'running' | 'stopped' | 'problem'

function parseStateFilter(raw: string | null): ContainerStateFilter {
  if (raw === 'running' || raw === 'stopped' || raw === 'problem') return raw
  if (raw === 'unhealthy') return 'problem'
  return 'all'
}

export default function ContainerPanel({ envId }: ContainerPanelProps) {
  const { t } = useTranslation()
  const { data: containers = [], isPlaceholderData, isFetching, error, refetch } = useContainers(envId)
  const updates = useImageUpdates(envId)
  const action = useContainerAction(envId)
  const pruneStoppedContainers = usePruneStoppedContainers(envId)

  const [stateParam, setStateParam] = usePageParam('state')
  const state = parseStateFilter(stateParam)
  const [search, setSearch] = usePageSearch()
  const [runDialogOpen, setRunDialogOpen] = useState(false)
  useCreateIntent(() => setRunDialogOpen(true))
  const [logTarget, setLogTarget] = useState<Container | null>(null)
  const [statsTarget, setStatsTarget] = useState<Container | null>(null)
  const [execTarget, setExecTarget] = useState<Container | null>(null)
  const [inspectTarget, setInspectTarget] = useState<Container | null>(null)
  const [removeTarget, setRemoveTarget] = useState<Container | null>(null)
  const [cleanupOpen, setCleanupOpen] = useState(false)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return containers.filter((c) => {
      if (state === 'running' && c.state !== 'running') return false
      if (state === 'stopped' && c.state !== 'exited' && c.state !== 'dead') return false
      if (state === 'problem' && !isProblemContainer(c)) return false
      return (
        !q || [c.name, c.image, c.stack, c.id, c.state, ...c.volumes].some((value) => value.toLowerCase().includes(q))
      )
    })
  }, [containers, search, state])

  const [, navigate] = useLocation()
  const selectState = (next: ContainerStateFilter) => {
    setStateParam(next === 'all' ? '' : next)
  }
  const [edit, setEdit] = useState<SpecTarget | null>(null)
  const [selected, setSelected] = useState(new Set<string>())
  const [inline, setInline] = useState(false)
  const { table, stats } = useInlineStats(envId, filtered, inline)
  const targets = selectedContainers(filtered, selected)

  const runAction = (containerId: string, kind: ContainerAction, force?: boolean) => {
    action.mutate({ containerId, action: kind, force })
  }

  const columns: ColumnDef<Container>[] = useMemo(
    () => [
      {
        id: 'select',
        meta: { width: '2.5rem' },
        header: function SelectAll() {
          const { filtered, selectedCount, setSelected } = useContext(TableState)!
          return (
            <Checkbox
              aria-label={t('ui.workbench.selectAll')}
              checked={selectedCount === filtered.length && selectedCount > 0}
              indeterminate={selectedCount > 0 && selectedCount < filtered.length}
              onCheckedChange={(checked) => setSelected(new Set(checked ? filtered.map((c) => c.id) : []))}
            />
          )
        },
        cell: function SelectRow({ row }) {
          const { selected, setSelected } = useContext(TableState)!
          return (
            <Checkbox
              aria-label={row.original.name}
              checked={selected.has(row.original.id)}
              onCheckedChange={(checked) =>
                setSelected((prev) => {
                  const next = new Set(prev)
                  if (checked) next.add(row.original.id)
                  else next.delete(row.original.id)
                  return next
                })
              }
            />
          )
        },
      },
      {
        id: 'name',
        meta: { width: '10rem' },
        header: t('ui.common.name'),
        cell: ({ row }) => {
          const c = row.original
          return (
            <>
              <button
                type="button"
                className="block cursor-pointer font-medium text-primary hover:underline"
                title={c.name}
                onClick={() => navigate(environmentPath(envId, 'containers', c.id))}
              >
                {c.name}
              </button>
              <div className="mt-0.5 flex items-center gap-1 font-mono text-xs" title={c.id}>
                {c.id.slice(0, 12)}
                {hasUpdate(updates, c.image) && <ToneBadge tone="warning">{t('ui.images.hasUpdate')}</ToneBadge>}
              </div>
            </>
          )
        },
      },
      {
        id: 'image',
        header: t('ui.containers.colImage'),
        cell: ({ row }) => <span title={row.original.image}>{row.original.image}</span>,
      },

      {
        id: 'state',
        header: t('ui.containers.colState'),
        cell: ({ row }) => {
          const c = row.original
          return <ContainerStateBadge state={c.state} />
        },
      },
      ...(inline
        ? ([
            {
              id: 'cpu',
              header: 'CPU',
              meta: { width: '5rem' },
              cell: function Cpu({ row }) {
                const { stats } = useContext(TableState)!
                const value = stats?.find((s) => s.container_id === row.original.id)?.cpu_percent
                return (
                  <span data-running-id={row.original.state === 'running' ? row.original.id : undefined}>
                    {value == null ? '—' : value.toFixed(1) + '%'}
                  </span>
                )
              },
            },
            {
              id: 'ram',
              header: 'RAM',
              meta: { width: '9rem' },
              cell: function Memory({ row }) {
                const { stats } = useContext(TableState)!
                const s = stats?.find((s) => s.container_id === row.original.id)
                return s ? (
                  <div title={s.mem_usage + ' / ' + s.mem_limit}>
                    <span className="text-xs">
                      {s.mem_usage} · {s.mem_percent ?? 0}%
                    </span>
                    <progress className="block h-1 w-full accent-primary" max={100} value={s.mem_percent ?? 0} />
                  </div>
                ) : (
                  '—'
                )
              },
            },
          ] satisfies ColumnDef<Container>[])
        : []),
      {
        id: 'health',
        header: t('ui.workbench.health'),
        meta: { width: '12rem' },
        cell: ({ row }) => {
          const c = row.original
          const health = getContainerHealth(c.status)
          return (
            <div className="flex items-center gap-1.5 text-xs" title={c.status}>
              {health === 'healthy' && <HeartPulse className="size-4 shrink-0 text-chart-3" />}
              {health === 'unhealthy' && <HeartCrack className="size-4 shrink-0 text-destructive" />}
              <span className="truncate">{c.status || '—'}</span>
            </div>
          )
        },
      },
      {
        id: 'stack',
        header: 'Stack',
        cell: ({ row }) => <span title={row.original.stack}>{row.original.stack || '-'}</span>,
      },
      {
        id: 'ip',
        header: 'IP',
        cell: ({ row }) => <span>{row.original.ip || '-'}</span>,
      },
      {
        id: 'ports',
        header: t('ui.containers.colPorts'),
        meta: { width: '14rem' },
        cell: ({ row }) => <ContainerPortsCell ports={row.original.ports} />,
      },
      {
        id: 'created',
        header: t('ui.common.created'),
        cell: ({ row }) => <span title={row.original.created_at || undefined}>{row.original.created_ago}</span>,
      },
      {
        id: 'actions',
        header: t('ui.common.actions'),
        meta: { width: '3rem' },
        cell: ({ row }) => {
          const c = row.original
          return (
            <ContainerActionsMenu
              container={c}
              busy={action.isPending}
              onDetails={() => navigate(environmentPath(envId, 'containers', c.id))}
              onEdit={(mode) => setEdit({ containerId: c.id, mode })}
              onAction={(a) => runAction(c.id, a)}
              onRemove={() => setRemoveTarget(c)}
              onExec={() => setExecTarget(c)}
              onStats={() => setStatsTarget(c)}
              onLog={() => setLogTarget(c)}
              onInspect={() => setInspectTarget(c)}
            />
          )
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, updates, action.isPending, inline, envId, navigate]
  )

  const removeDescription = removeTarget
    ? shouldForceRemoveContainer(removeTarget.state)
      ? t('ui.containers.forceRemoveDesc', { name: removeTarget.name })
      : t('ui.containers.removeDesc', { name: removeTarget.name })
    : ''
  const removeConfirmText =
    removeTarget && shouldForceRemoveContainer(removeTarget.state)
      ? t('ui.containers.forceRemove')
      : t('ui.common.delete')

  const filtering = Boolean(search.trim() || state !== 'all')
  const showEmptyAction = !filtering && !containers.length && !isPlaceholderData && !error
  const createButton = (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={() => setRunDialogOpen(true)}>
      <Plus />
      {t('ui.containers.run')}
    </Button>
  )

  return (
    <PageShell>
      <PageToolbar
        right={!showEmptyAction && createButton}
        tools={
          <>
            <ToolbarButton
              iconOnly
              icon={Activity}
              label={t('ui.workbench.inline')}
              aria-pressed={inline}
              className="aria-pressed:text-primary"
              onClick={() => setInline(!inline)}
            />
            <ToolbarButton
              iconOnly
              icon={Eraser}
              label={t('ui.containers.pruneTitle')}
              onClick={() => setCleanupOpen(true)}
            />
            <RefreshButton busy={isFetching} onClick={() => void refetch()} />
          </>
        }
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.containers')} value={search} onChange={setSearch} />
        <ToolbarFilters label={t('ui.containers.colState')}>
          {(
            [
              ['all', t('ui.containers.all')],
              ['running', t('ui.containers.stateRunning')],
              ['stopped', t('ui.containers.stateExited')],
              ['problem', t('ui.containers.problem')],
            ] as const
          ).map(([key, label]) => (
            <Button key={key} size="sm" variant="ghost" aria-pressed={state === key} onClick={() => selectState(key)}>
              {label}
            </Button>
          ))}
        </ToolbarFilters>
      </PageToolbar>
      <BatchActions envId={envId} rows={targets} clear={() => setSelected(new Set())} />
      <PageContent bleed>
        <div ref={table} className="flex min-h-0 flex-1 flex-col">
          <TableState.Provider value={{ selected, setSelected, selectedCount: targets.length, filtered, stats }}>
            <DataTable<Container>
              tableClassName={inline ? 'min-w-[1390px]' : 'min-w-[1160px]'}
              columns={columns}
              data={filtered}
              getRowId={(c) => c.id}
              loading={isPlaceholderData}
              error={error}
              empty={
                filtering
                  ? {
                      illustration: 'search',
                      title: search ? t('ui.containers.noMatch', { query: search }) : t('ui.common.noMatch'),
                    }
                  : {
                      illustration: 'containers',
                      title: t('ui.containers.empty'),
                      description: t('ui.containers.emptyBody'),
                      action: createButton,
                    }
              }
            />
          </TableState.Provider>
        </div>
      </PageContent>
      <DialogPresence>
        {edit && <SpecDialog envId={envId} target={edit} onClose={() => setEdit(null)} />}
      </DialogPresence>
      <DialogPresence>
        {logTarget ? (
          <LogDialog
            envId={envId}
            containerId={logTarget.id}
            containerName={logTarget.name}
            onClose={() => setLogTarget(null)}
          />
        ) : null}
      </DialogPresence>

      <DialogPresence>
        {statsTarget ? (
          <StatsDialog
            envId={envId}
            containerId={statsTarget.id}
            containerName={statsTarget.name}
            onClose={() => setStatsTarget(null)}
          />
        ) : null}
      </DialogPresence>

      <DialogPresence>
        {inspectTarget ? (
          <ResourceInspectDialog
            envId={envId}
            kind="container"
            targetId={inspectTarget.id}
            targetLabel={inspectTarget.name}
            onClose={() => setInspectTarget(null)}
          />
        ) : null}
      </DialogPresence>

      <DialogPresence>
        {execTarget ? (
          <ContainerExecDialog
            open={execTarget !== null}
            envId={envId}
            containerId={execTarget.id}
            containerName={execTarget.name}
            onClose={() => setExecTarget(null)}
          />
        ) : null}
      </DialogPresence>

      <RunContainerDialog open={runDialogOpen} onOpenChange={setRunDialogOpen} envId={envId} />

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null)
        }}
        title={t('ui.containers.deleteTitle')}
        description={removeDescription}
        destructive
        confirmText={removeConfirmText}
        onConfirm={() => {
          if (!removeTarget) return
          const force = shouldForceRemoveContainer(removeTarget.state)
          runAction(removeTarget.id, 'remove', force)
        }}
      />

      <ConfirmDialog
        open={cleanupOpen}
        onOpenChange={setCleanupOpen}
        title={t('ui.containers.pruneTitle')}
        description={t('ui.containers.pruneDesc')}
        destructive
        confirmText={t('ui.containers.pruneTitle')}
        onConfirm={() => {
          pruneStoppedContainers.mutate()
        }}
      />
    </PageShell>
  )
}
