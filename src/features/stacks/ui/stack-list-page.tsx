import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { surfaceCard } from '@/shared/styles/variants'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { GitBranch, Plus, ScanSearch } from 'lucide-react'
import { useContainers } from '@/features/containers/api/use-containers'
import { StackUpdateDialogs } from '@/features/stacks/ui/stack-updates'
import { useStackUpdates } from '@/features/stacks/api/use-stack-updates'
import type { Container } from '@/types/app-bindings'
import {
  PageShell,
  PageToolbar,
  ToolbarButton,
  PageContent,
  ToolbarSearch,
  FilterSelect,
  EmptyState,
  RefreshButton,
} from '@/shared/components'
import { useStacks, useDiscoverExternalStacks } from '@/features/stacks/api/use-stacks'
import { useGitStacks } from '@/features/gitops/api/use-git-stacks'
import { GitStackStatus } from '@/features/stacks/ui/git-stack-status'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { filterStacks, statusLabels, sourceLabels, statuses, sources } from '@/features/stacks/model/env-vars'
import { CreateGitStackDialog } from '@/features/stacks/ui/create-git-stack-dialog'
import { CreateStackDialog } from '@/features/stacks/ui/create-stack-dialog'
import { AdoptStackDialog } from '@/features/stacks/ui/adopt-stack-dialog'
import { StackActions, StackStatus } from '@/features/stacks/ui/stack-actions'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import type { Environment } from '@/features/environments/model/environment-schema'
import { environmentPath } from '@/shared/lib/app-router'
import { StackPorts } from '@/features/stacks/ui/stack-ports'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'

export function StackListPage({ environment }: { environment: Environment }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const envId = environment.id
  const stacks = useStacks(envId)
  const hasGit = stacks.data?.some((s) => s.source_type === 'git') ?? false
  const git = useGitStacks(envId, hasGit)
  const bindings = new Map(git.data?.map(({ binding }) => [binding.stack_id, binding]))
  const updates = useStackUpdates(envId)
  const containers = useContainers(envId, !!stacks.data?.length)
  const byStack = new Map<string, Container[]>()
  for (const container of containers.data ?? []) {
    if (!container.stack) continue
    const group = byStack.get(container.stack) ?? []
    group.push(container)
    byStack.set(container.stack, group)
  }
  const external = useDiscoverExternalStacks(envId)
  const operation = useStackOperation(envId)
  const [search, setSearch] = usePageSearch()
  const params = usePageParams()
  const [status, setStatus] = useState(params.get('status') ?? 'all')
  const [source, setSource] = useState(params.get('source') ?? 'all')
  const position = useListPosition(stacks.isSuccess)
  function openStack(id: string, tab?: 'git' | 'logs') {
    const filters = new URLSearchParams()
    if (search) filters.set('q', search)
    if (status !== 'all') filters.set('status', status)
    if (source !== 'all') filters.set('source', source)
    position.capture(filters)
    const path = filters.size
      ? linkedDetailPath(envId, 'stacks', id, environmentPath(envId, 'stacks'), filters)
      : environmentPath(envId, 'stacks', id)
    navigate(tab ? path + (filters.size ? '&' : '?') + 'tab=' + tab : path)
  }
  const [dialog, setDialog] = useState<'create' | 'adopt' | 'git' | null>(null)
  useCreateIntent(() => setDialog('create'))
  const visible = filterStacks(stacks.data ?? [], search, status, source)
  const refreshing = stacks.isFetching || external.isFetching
  const showEmptyAction = stacks.isSuccess && stacks.data.length === 0
  const secondaryProps = showEmptyAction ? ({ variant: 'ghost', size: 'sm' } as const) : {}
  const otherActions = (
    <>
      <ToolbarButton
        {...secondaryProps}
        icon={ScanSearch}
        label={t('ui.stacks.discover')}
        onClick={() => setDialog('adopt')}
      >
        {!!external.data?.length && (
          <span className="text-muted-foreground tabular-nums">({external.data.length})</span>
        )}
      </ToolbarButton>
      <ToolbarButton
        {...secondaryProps}
        icon={GitBranch}
        label={t('ui.gitops.fromGit')}
        onClick={() => setDialog('git')}
      />
    </>
  )
  const createButton = (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={() => setDialog('create')}>
      <Plus />
      {t('ui.stacks.create')}
    </Button>
  )

  return (
    <PageShell>
      <PageToolbar
        right={
          !showEmptyAction && (
            <ButtonGroup aria-label={t('ui.nav.stacks')}>
              {createButton}
              {otherActions}
            </ButtonGroup>
          )
        }
        tools={
          <RefreshButton
            busy={refreshing}
            onClick={() => {
              void stacks.refetch()
              void containers.refetch()
              void external.refetch()
              if (hasGit) void git.refetch()
            }}
          />
        }
      >
        <ToolbarSearch value={search} onChange={setSearch} placeholder={t('ui.stacks.search')} />
        <FilterSelect
          size="default"
          label={t('ui.stacks.allStatuses')}
          value={status}
          onValueChange={setStatus}
          options={[
            { value: 'all', label: t('ui.stacks.allStatuses') },
            ...statuses.map((s) => ({ value: s, label: t(statusLabels[s]) })),
          ]}
        />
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
      <PageContent ref={position.ref} loading={stacks.isPending} className="space-y-3 text-sm">
        {stacks.error ? (
          <QueryErrorAlert compact error={stacks.error} onRetry={stacks.refetch} />
        ) : showEmptyAction ? (
          <EmptyState
            illustration="stacks"
            title={t('ui.nav.stacks')}
            description={t('ui.stacks.none')}
            action={createButton}
            secondaryActions={otherActions}
          />
        ) : (
          !visible.length && (
            <EmptyState
              illustration="search"
              title={t('ui.common.noMatch')}
              onClearFilters={() => {
                setSearch('')
                setStatus('all')
                setSource('all')
                navigate(environmentPath(envId, 'stacks'), { replace: true })
              }}
            />
          )
        )}
        {visible.map((stack) => {
          const binding = bindings.get(stack.id)
          return (
            <article
              key={stack.id}
              className={`group relative space-y-2 px-4 py-3.5 transition-colors hover:border-primary/35 hover:bg-muted/15 ${surfaceCard}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5 whitespace-nowrap">
                  <button
                    title={stack.name}
                    className="cursor-pointer truncate text-sm font-semibold transition-colors group-hover:text-primary after:absolute after:inset-0 after:rounded-xl"
                    onClick={() => openStack(stack.id)}
                  >
                    {stack.name}
                  </button>
                  <StackStatus stack={stack} />
                  {binding && (
                    <button
                      className="relative max-w-52 min-w-0 truncate [&>span]:max-w-full"
                      title={[binding.repository_name, binding.branch, binding.last_commit_sha?.slice(0, 8)]
                        .filter(Boolean)
                        .join('\n')}
                      onClick={() => openStack(stack.id, 'git')}
                    >
                      <GitStackStatus binding={binding} />
                    </button>
                  )}
                </div>
                <div className="relative ml-auto">
                  <StackActions
                    stack={stack}
                    updates={updates}
                    containers={byStack.get(stack.name) ?? []}
                    operation={operation}
                    compact
                    onLogs={() => openStack(stack.id, 'logs')}
                    disabled={binding?.last_sync_status === 'deploying'}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                <code className="flex-1 basis-36 truncate" title={stack.working_dir}>
                  {stack.working_dir}
                </code>
                {!!stack.ports.length && <StackPorts ports={stack.ports} environment={environment} />}
              </div>
            </article>
          )
        })}
      </PageContent>
      <DialogPresence>
        {dialog === 'git' && <CreateGitStackDialog envId={envId} onClose={() => setDialog(null)} />}
      </DialogPresence>
      <DialogPresence>
        {dialog === 'create' && (
          <CreateStackDialog operation={operation} envId={envId} onClose={() => setDialog(null)} />
        )}
      </DialogPresence>
      <DialogPresence>
        {dialog === 'adopt' && <AdoptStackDialog envId={envId} onClose={() => setDialog(null)} />}
      </DialogPresence>
      <StackUpdateDialogs
        updates={updates}
        operation={operation}
        disabled={operation.busy || bindings.get(updates.target?.stack.id ?? '')?.last_sync_status === 'deploying'}
      />
      {operation.task && (
        <DeploymentDialog
          key={operation.task.id}
          task={operation.task}
          close={() => {
            operation.setOpen(false)
            setDialog(null)
          }}
          edit={dialog === 'create' ? () => operation.setOpen(false) : undefined}
          select={operation.select}
        />
      )}
    </PageShell>
  )
}
