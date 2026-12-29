import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { Activity, Plus } from 'lucide-react'
import { useContainers } from '@/features/containers/api/use-containers'
import { useGitStacks } from '@/features/gitops/api/use-git-stacks'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { useStackUpdates } from '@/features/stacks/api/use-stack-updates'
import { useStacks } from '@/features/stacks/api/use-stacks'
import { filterStacks, sourceLabels, sources } from '@/features/stacks/model/env-vars'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import { StackActions } from '@/features/stacks/ui/stack-actions'
import { StackTable } from '@/features/stacks/ui/stack-table'
import { StackUpdateDialogs } from '@/features/stacks/ui/stack-updates'
import { useStackTable } from '@/features/stacks/ui/use-stack-table'
import {
  FilterSelect,
  PageContent,
  PageShell,
  PageToolbar,
  RefreshButton,
  ToolbarButton,
  ToolbarFilters,
  ToolbarSearch,
} from '@/shared/components'
import { ColumnSettings } from '@/shared/components/data-table'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { environmentPath, stackEditorPath } from '@/shared/lib/app-router'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { Button } from '@/shared/ui/button'
import type { Container, StackSummary } from '@/types/app-bindings'

type StackStateFilter = 'all' | 'running' | 'problem' | 'stopped'

function parseStateFilter(raw: string | null): StackStateFilter {
  if (raw === 'running' || raw === 'problem' || raw === 'stopped') return raw
  if (raw === 'partial') return 'problem'
  return 'all'
}

export function StackListPage({ environment }: { environment: Environment }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const envId = environment.id
  const canCreate = environment.capabilities.host_shell
  const controls = useStackTable()
  const stacks = useStacks(envId)
  const hasGit = stacks.data?.some((s) => s.source_type === 'git') ?? false
  const git = useGitStacks(envId, hasGit)
  const bindings = useMemo(() => new Map(git.data?.map(({ binding }) => [binding.stack_id, binding])), [git.data])
  const updates = useStackUpdates(envId)
  const containers = useContainers(envId, Boolean(stacks.data?.length))
  const containerList = useMemo(() => containers.data ?? [], [containers.data])
  const byStack = useMemo(() => {
    const map = new Map<string, Container[]>()
    for (const container of containerList) {
      if (!container.stack) continue
      const group = map.get(container.stack) ?? []
      group.push(container)
      map.set(container.stack, group)
    }
    return map
  }, [containerList])

  const operation = useStackOperation(envId)
  const [search, setSearch] = usePageSearch()
  const params = usePageParams()
  const [status, setStatus] = useState<StackStateFilter>(() => parseStateFilter(params.get('status')))
  const [source, setSource] = useState(params.get('source') ?? 'all')
  const position = useListPosition(stacks.isSuccess)
  const { visibility } = controls.view
  const inline = Boolean(visibility.cpu || visibility.ram || visibility.netIo || visibility.diskIo)

  const openStack = useCallback(
    (id: string, tab?: 'git' | 'logs') => {
      const filters = new URLSearchParams()
      if (search) filters.set('q', search)
      if (status !== 'all') filters.set('status', status)
      if (source !== 'all') filters.set('source', source)
      position.capture(filters)
      const path = filters.size
        ? linkedDetailPath(envId, 'stacks', id, environmentPath(envId, 'stacks'), filters)
        : environmentPath(envId, 'stacks', id)
      navigate(tab ? path + (filters.size ? '&' : '?') + 'tab=' + tab : path)
    },
    [envId, navigate, position, search, source, status]
  )

  useCreateIntent(() => {
    if (canCreate) navigate(stackEditorPath(envId))
  })

  const rows = useMemo(() => stacks.data ?? [], [stacks.data])
  const visible = useMemo(() => filterStacks(rows, search, status, source), [rows, search, status, source])
  const refreshing = stacks.isFetching || containers.isFetching
  const filtering = Boolean(search.trim() || status !== 'all' || source !== 'all')
  const showEmptyAction = stacks.isSuccess && rows.length === 0

  const createButton = canCreate ? (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={() => navigate(stackEditorPath(envId))}>
      <Plus />
      {t('ui.stacks.create')}
    </Button>
  ) : null

  const renderActions = useCallback(
    (stack: StackSummary) => {
      const binding = bindings.get(stack.id)
      return (
        <StackActions
          stack={stack}
          updates={updates}
          containers={byStack.get(stack.name) ?? []}
          operation={operation}
          compact
          composeAvailable={stack.editable}
          onLogs={stack.editable ? () => openStack(stack.id, 'logs') : undefined}
          disabled={binding?.last_sync_status === 'deploying'}
        />
      )
    },
    [bindings, byStack, openStack, operation, updates]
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
            <ColumnSettings {...controls} />
            <RefreshButton
              busy={refreshing}
              onClick={() => {
                void stacks.refetch()
                void containers.refetch()
                if (hasGit) void git.refetch()
              }}
            />
          </>
        }
      >
        <ToolbarSearch value={search} onChange={setSearch} placeholder={t('ui.stacks.search')} />
        <ToolbarFilters label={t('ui.containers.colState')}>
          {(
            [
              ['all', t('ui.containers.all')],
              ['running', t('ui.stacks.running')],
              ['problem', t('ui.stacks.problem')],
              ['stopped', t('ui.stacks.stopped')],
            ] as const
          ).map(([key, label]) => (
            <Button key={key} size="sm" variant="ghost" aria-pressed={status === key} onClick={() => setStatus(key)}>
              {label}
            </Button>
          ))}
        </ToolbarFilters>
        <FilterSelect
          size="default"
          label={t('ui.stacks.allSources')}
          value={source}
          onValueChange={setSource}
          options={[
            { value: 'all', label: t('ui.stacks.allSources') },
            ...sources.map((s) => ({ value: s, label: t(sourceLabels[s]) })),
          ]}
        />
      </PageToolbar>
      <PageContent ref={position.ref} bleed>
        <StackTable
          envId={envId}
          controls={controls}
          data={visible}
          containers={containerList}
          byStack={byStack}
          bindings={bindings}
          loading={stacks.isPending}
          error={stacks.error}
          onOpen={openStack}
          renderActions={renderActions}
          empty={
            filtering
              ? {
                  illustration: 'search',
                  title: t('ui.common.noMatch'),
                  onClearFilters: () => {
                    setSearch('')
                    setStatus('all')
                    setSource('all')
                    navigate(environmentPath(envId, 'stacks'), { replace: true })
                  },
                }
              : {
                  illustration: 'stacks',
                  title: t('ui.nav.stacks'),
                  description: t('ui.stacks.none'),
                  action: createButton ?? undefined,
                }
          }
        />
      </PageContent>
      <StackUpdateDialogs
        updates={updates}
        operation={operation}
        disabled={operation.busy || bindings.get(updates.target?.stack.id ?? '')?.last_sync_status === 'deploying'}
      />
      {operation.task && (
        <DeploymentDialog
          key={operation.task.id}
          task={operation.task}
          close={() => operation.setOpen(false)}
          select={operation.select}
        />
      )}
    </PageShell>
  )
}
