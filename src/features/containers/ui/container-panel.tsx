import { ColumnSettings } from '@/shared/components/data-table'
import { useContainerTable } from '@/features/containers/ui/use-container-table'
import { ContainerTable } from '@/features/containers/ui/container-table'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useLocation } from 'wouter'
import { usePageParam } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { SpecDialog, type SpecTarget } from '@/features/containers/ui/run-container/spec-dialog'
import { BatchActions } from '@/features/containers/ui/batch-actions'
import { selectedContainers } from '@/features/containers/lib/container-workbench'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Eraser, Activity } from 'lucide-react'
import type { Container } from '@/types/app-bindings'
import LogDialog from '@/features/containers/ui/log-dialog'
import StatsDialog from '@/features/containers/ui/stats-dialog'
import ContainerExecDialog from '@/features/containers/ui/container-exec-dialog'
import ResourceInspectDialog from '@/features/resources/ui/resource-inspect-dialog'
import { Button } from '@/shared/ui/button'
import {
  ConfirmDialog,
  PageShell,
  PageToolbar,
  ToolbarButton,
  ToolbarFilters,
  PageContent,
  ToolbarSearch,
  RefreshButton,
} from '@/shared/components'
import { ContainerActionsMenu } from '@/features/containers/ui/container-actions-menu'
import RunContainerDialog from '@/features/containers/ui/run-container/run-container-dialog'
import { isProblemContainer, shouldForceRemoveContainer } from '@/features/containers/lib/container-state'
import {
  useContainerAction,
  useContainers,
  usePruneStoppedContainers,
  type ContainerAction,
} from '@/features/containers/api/use-containers'

interface ContainerPanelProps {
  envId: string
}

type ContainerStateFilter = 'all' | 'running' | 'stopped' | 'problem'

function parseStateFilter(raw: string | null): ContainerStateFilter {
  if (raw === 'running' || raw === 'stopped' || raw === 'problem') return raw
  if (raw === 'unhealthy') return 'problem'
  return 'all'
}

export default function ContainerPanel({ envId }: ContainerPanelProps) {
  const controls = useContainerTable(envId)
  const { t } = useTranslation()
  const { data: containers = [], isPlaceholderData, isFetching, error, refetch } = useContainers(envId)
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
  const { visibility } = controls.view
  const inline = visibility.cpu || visibility.ram
  const targets = selectedContainers(filtered, selected)

  const runAction = (containerId: string, kind: ContainerAction, force?: boolean) => {
    action.mutate({ containerId, action: kind, force })
  }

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
              onClick={() => controls.view.update({ visibility: { ...visibility, cpu: !inline, ram: !inline } })}
            />
            <ToolbarButton
              iconOnly
              icon={Eraser}
              label={t('ui.containers.pruneTitle')}
              onClick={() => setCleanupOpen(true)}
            />
            <ColumnSettings {...controls} />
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
        <ContainerTable
          controls={controls}
          envId={envId}
          data={filtered}
          loading={isPlaceholderData}
          error={error}
          selected={selected}
          setSelected={setSelected}
          selectedCount={targets.length}
          renderActions={(c) => (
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
          )}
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

      <DialogPresence>
        {runDialogOpen && <RunContainerDialog open onOpenChange={setRunDialogOpen} envId={envId} />}
      </DialogPresence>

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
