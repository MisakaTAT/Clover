import { DialogPresence } from '@/shared/components/dialog-presence'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { FileText, Folder, GitBranch, Plus, ScanSearch } from 'lucide-react'
import { useContainers } from '@/features/containers/api/use-containers'
import { hasUpdate, useImageUpdates } from '@/features/images/api/use-image-updates'
import {
  ToneBadge,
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
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { filterStacks, statusLabels, sourceLabels, statuses, sources } from '@/features/stacks/model/env-vars'
import { CreateGitStackDialog } from '@/features/stacks/ui/create-git-stack-dialog'
import { CreateStackDialog } from '@/features/stacks/ui/create-stack-dialog'
import { AdoptStackDialog } from '@/features/stacks/ui/adopt-stack-dialog'
import { StackActions, StackStatus } from '@/features/stacks/ui/stack-actions'
import { StackOpLogDrawer } from '@/features/stacks/ui/stack-op-log-drawer'
import type { Environment } from '@/features/environments/model/environment-schema'
import { environmentPath } from '@/shared/lib/app-router'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'

function StackPort({ port, environment }: { port: string; environment: Environment }) {
  const match = /^(.+):(\d+)->(\d+)\/tcp$/i.exec(port)
  const remote = environment.connection.kind === 'ssh'
  if (!match || (remote && ['127.0.0.1', '[::1]'].includes(match[1]))) {
    return <span className="font-mono text-xs text-muted-foreground">{port}</span>
  }
  const host = environment.connection.kind === 'ssh' ? environment.connection.host : 'localhost'
  const address = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host
  const url = (match[3] === '443' ? 'https' : 'http') + '://' + address + ':' + match[2]
  return (
    <button
      className="relative font-mono text-xs text-muted-foreground hover:text-primary hover:underline"
      title={url}
      onClick={() => void openUrl(url).catch((error) => toastAppError(error))}
    >
      {port}
    </button>
  )
}

export function StackListPage({ environment }: { environment: Environment }) {
  const { t, i18n } = useTranslation()
  const [, navigate] = useLocation()
  const envId = environment.id
  const stacks = useStacks(envId)
  const updates = useImageUpdates(envId)
  const containers = useContainers(envId, !!updates?.size)
  const outdated = new Set(containers.data?.filter((c) => hasUpdate(updates, c.image)).map((c) => c.stack))
  const external = useDiscoverExternalStacks(envId)
  const operation = useStackOperation(envId)
  const [search, setSearch] = usePageSearch()
  const [status, setStatus] = useState('all')
  const [source, setSource] = useState('all')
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
        {!!external.data?.length && <span className="text-muted-foreground">({external.data.length})</span>}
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
              void external.refetch()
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
      <PageContent loading={stacks.isPending} className="space-y-3 text-sm">
        {stacks.error ? (
          <p role="alert">
            {getErrorMessage(stacks.error)}{' '}
            <Button variant="outline" onClick={() => void stacks.refetch()}>
              {t('ui.common.retry')}
            </Button>
          </p>
        ) : showEmptyAction ? (
          <EmptyState
            illustration="stacks"
            title={t('ui.nav.stacks')}
            description={t('ui.stacks.none')}
            action={createButton}
            secondaryActions={otherActions}
          />
        ) : (
          !visible.length && <EmptyState illustration="search" title={t('ui.common.noMatch')} />
        )}
        {visible.map((stack) => {
          const path = environmentPath(envId, 'stacks', stack.id)
          return (
            <article
              key={stack.id}
              className="relative space-y-2.5 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40"
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="cursor-pointer truncate text-base font-semibold after:absolute after:inset-0 after:rounded-xl hover:text-primary"
                  onClick={() => navigate(path)}
                >
                  {stack.name}
                </button>
                <StackStatus stack={stack} />
                {outdated.has(stack.name) && <ToneBadge tone="warning">{t('ui.images.hasUpdate')}</ToneBadge>}
                <div className="relative ml-auto flex flex-wrap items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={t('ui.containers.logs')}
                    aria-label={t('ui.containers.logs')}
                    onClick={() => navigate(path + '?tab=logs')}
                  >
                    <FileText />
                  </Button>
                  <StackActions stack={stack} operation={operation} compact />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Folder className="size-3.5" />
                <code className="truncate" title={stack.working_dir}>
                  {stack.working_dir}
                </code>
                <time className="ml-auto" dateTime={stack.updated_at}>
                  {t('ui.stacks.updated', { date: new Date(stack.updated_at).toLocaleString(i18n.language) })}
                </time>
              </div>
              {!!stack.ports.length && (
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {stack.ports.map((port) => (
                    <StackPort key={port} port={port} environment={environment} />
                  ))}
                </div>
              )}
            </article>
          )
        })}
      </PageContent>
      <DialogPresence>
        {dialog === 'git' && <CreateGitStackDialog envId={envId} onClose={() => setDialog(null)} />}
      </DialogPresence>
      <DialogPresence>
        {dialog === 'create' && <CreateStackDialog envId={envId} onClose={() => setDialog(null)} />}
      </DialogPresence>
      <DialogPresence>
        {dialog === 'adopt' && <AdoptStackDialog envId={envId} onClose={() => setDialog(null)} />}
      </DialogPresence>
      <StackOpLogDrawer {...operation} />
    </PageShell>
  )
}
