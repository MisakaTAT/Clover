import { useOpenContainerEditor } from '@/features/containers/ui/run-container/use-open-container-editor'
import { ColumnSettings } from '@/shared/components/data-table'
import { useContainerTable } from '@/features/containers/ui/use-container-table'
import { ContainerTable } from '@/features/containers/ui/container-table'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useLocation } from 'wouter'
import { usePageParam } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { BatchActions } from '@/features/containers/ui/batch-actions'
import { selectedContainers } from '@/features/containers/lib/container-workbench'
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, Eraser, Activity } from 'lucide-react'
import type { Container } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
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
import { useStacks } from '@/features/stacks/api/use-stacks'
import { AdoptStackDialog } from '@/features/stacks/ui/adopt-stack-dialog'
import { isProblemContainer, isActiveContainer, removeContainerPrompt } from '@/features/containers/lib/container-state'
import {
  useContainerAction,
  useContainers,
  usePruneStoppedContainers,
  type ContainerAction,
} from '@/features/containers/api/use-containers'

interface ContainerPanelProps {
  envId: string
  canManageStacks: boolean
}

type ContainerStateFilter = 'all' | 'running' | 'stopped' | 'problem'

function parseStateFilter(raw: string | null): ContainerStateFilter {
  if (raw === 'running' || raw === 'stopped' || raw === 'problem') return raw
  return 'all'
}

export default function ContainerPanel({ envId, canManageStacks }: ContainerPanelProps) {
  const controls = useContainerTable()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: containers = [], isPlaceholderData, isFetching, error, refetch } = useContainers(envId)
  const showStacks = canManageStacks && controls.view.visibility.stack !== false && containers.some((c) => c.stack)
  const stacks = useStacks(envId, showStacks)
  const stackIds = useMemo(
    () => (showStacks && stacks.isSuccess ? new Map(stacks.data.map((stack) => [stack.name, stack.id])) : undefined),
    [showStacks, stacks.data, stacks.isSuccess]
  )
  const action = useContainerAction(envId)
  const pruneStoppedContainers = usePruneStoppedContainers(envId)

  const [stateParam, setStateParam] = usePageParam('state')
  const state = parseStateFilter(stateParam)
  const [search, setSearch] = usePageSearch()
  const [removeTarget, setRemoveTarget] = useState<Container | null>(null)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [adopting, setAdopting] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return containers.filter((c) => {
      if (state === 'running' && c.state !== 'running') return false
      if (state === 'stopped' && !['exited', 'dead', 'created'].includes(c.state)) return false
      if (state === 'problem' && !isProblemContainer(c)) return false
      return (
        !q || [c.name, c.image, c.stack, c.id, c.state, ...c.volumes].some((value) => value.toLowerCase().includes(q))
      )
    })
  }, [containers, search, state])

  const [location, navigate] = useLocation()
  const position = useListPosition(!isPlaceholderData)
  const openEditor = useOpenContainerEditor(envId, position.capture)
  function openDetails(id: string, tab?: string) {
    const params = new URLSearchParams()
    if (state !== 'all') params.set('state', state)
    if (search) params.set('q', search)
    position.capture(params)
    if (tab) params.set('tab', tab)
    navigate(environmentPath(envId, 'containers', id) + (params.size ? '?' + params : ''))
  }
  function openStack(name: string) {
    if (!stackIds) return
    const id = stackIds.get(name)
    if (id) {
      const params = new URLSearchParams()
      if (state !== 'all') params.set('state', state)
      if (search) params.set('q', search)
      position.capture(params)
      navigate(linkedDetailPath(envId, 'stacks', id, location, params))
    } else {
      setAdopting(name)
    }
  }
  const selectState = (next: ContainerStateFilter) => {
    setStateParam(next === 'all' ? '' : next)
  }
  const [selected, setSelected] = useState(new Set<string>())
  const { visibility } = controls.view
  const inline = Boolean(visibility.cpu || visibility.ram || visibility.netIo || visibility.diskIo)
  const targets = selectedContainers(filtered, selected)

  const runAction = (containerId: string, kind: ContainerAction, force?: boolean) => {
    action.mutate({ containerId, action: kind, force })
  }

  const force = removeTarget !== null && isActiveContainer(removeTarget.state)
  const filtering = Boolean(search.trim() || state !== 'all')
  const showEmptyAction = !filtering && !containers.length && !isPlaceholderData && !error
  const createButton = (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={() => openEditor({ mode: 'create' })}>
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
              onClick={() =>
                controls.view.update({
                  visibility: { ...visibility, cpu: !inline, ram: !inline, netIo: !inline, diskIo: !inline },
                })
              }
            />
            <ToolbarButton
              iconOnly
              icon={Eraser}
              label={t('ui.containers.pruneTitle')}
              onClick={() => setCleanupOpen(true)}
            />
            <ColumnSettings {...controls} />
            <RefreshButton
              busy={isFetching}
              onClick={() =>
                void refetch().then(() =>
                  queryClient.invalidateQueries({ queryKey: [...qk.containers(envId), 'restart-counts'] })
                )
              }
            />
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
      {showStacks && stacks.isError && (
        <QueryErrorAlert
          compact
          className="border-b px-4 py-2"
          label={t('ui.containers.stackLookupFailed')}
          error={stacks.error}
          busy={stacks.isFetching}
          onRetry={() => void stacks.refetch()}
        />
      )}
      <BatchActions envId={envId} rows={targets} setSelected={setSelected} />
      <PageContent ref={position.ref} bleed>
        <ContainerTable
          controls={controls}
          envId={envId}
          data={filtered}
          loading={isPlaceholderData}
          error={error}
          selected={selected}
          setSelected={setSelected}
          selectedCount={targets.length}
          stackIds={stackIds}
          onStack={openStack}
          onDetails={openDetails}
          renderActions={(c) => (
            <ContainerActionsMenu
              container={c}
              busy={action.isPending}
              onDetails={(tab) => openDetails(c.id, tab)}
              onEdit={(mode) => openEditor({ containerId: c.id, mode })}
              onAction={(a) => runAction(c.id, a)}
              onRemove={() => setRemoveTarget(c)}
            />
          )}
          empty={
            filtering
              ? {
                  illustration: 'search',
                  title: search ? t('ui.containers.noMatch', { query: search }) : t('ui.common.noMatch'),
                  onClearFilters: () => {
                    setSearch('')
                    navigate(location, { replace: true })
                  },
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
        {removeTarget && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setRemoveTarget(null)
            }}
            {...removeContainerPrompt(t, removeTarget.name, force)}
            destructive
            onConfirm={() => runAction(removeTarget.id, 'remove', force)}
          />
        )}
      </DialogPresence>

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
      <DialogPresence>
        {adopting && <AdoptStackDialog envId={envId} initialProjectName={adopting} onClose={() => setAdopting(null)} />}
      </DialogPresence>
    </PageShell>
  )
}
