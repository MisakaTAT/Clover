import { useOpenContainerEditor } from '@/features/containers/ui/run-container/use-open-container-editor'
import { Overview } from '@/features/containers/ui/container-overview'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { hasUpdate, useImageUpdates } from '@/features/images/api/use-image-updates'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BarChart2,
  Check,
  Copy,
  FileText,
  Folder,
  LayoutGrid,
  Pencil,
  Play,
  ArrowDownToLine,
  RotateCcw,
  ScanSearch,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react'
import type { Environment } from '@/features/environments/model/environment-schema'
import { FileBrowser } from '@/features/files/ui/file-browser'
import TerminalPanel from '@/features/terminal/ui/terminal-panel'
import { commands } from '@/types/app-bindings'
import { containerStatsOptions } from '@/shared/api/metrics'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { environmentPath } from '@/shared/lib/app-router'
import {
  LoadingState,
  EmptyState,
  ConfirmDialog,
  ToneBadge,
  PageShell,
  PageContent,
  EntityHero,
  ToolbarButton,
  RefreshButton,
} from '@/shared/components'
import { usePageParam, usePageParams } from '@/shared/hooks/use-page-params'
import { CodeViewer } from '@/shared/components/code-viewer'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/shared/ui/tabs'
import { useContainerAction } from '@/features/containers/api/use-containers'
import { canStopContainer, shouldForceRemoveContainer } from '@/features/containers/lib/container-state'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { ContainerLogsView } from '@/features/containers/ui/container-logs-view'

const Stats = lazy(() => import('@/features/containers/ui/container-stats-view'))

function Inspect({ json }: { json: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex h-full flex-col">
      <div className="flex justify-end p-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void navigator.clipboard
              .writeText(json)
              .then(() => setCopied(true))
              .catch((e) => toastAppError(e))
          }
        >
          {copied ? <Check /> : <Copy />}
          {t('ui.common.copyJson')}
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <CodeViewer
          language="json"
          value={json}
          options={{ readOnly: true, automaticLayout: true, wordWrap: 'on', scrollBeyondLastLine: false }}
        />
      </div>
    </div>
  )
}

export function ContainerDetailPage({ environment, containerId }: { environment: Environment; containerId: string }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const openEditor = useOpenContainerEditor(environment.id)
  const [tab, setTab] = usePageParam('tab')
  const params = usePageParams()
  const envId = environment.id
  const [filesDirty, setFilesDirty] = useState(false)
  const [remove, setRemove] = useState(false)
  const queryClient = useQueryClient()
  const updates = useImageUpdates(envId)
  const update = useInvalidatingMutation({
    mutationFn: async () => {
      const spec = await commands.getContainerRecreateSpec(envId, containerId)
      return commands.recreateContainer(envId, containerId, spec, true)
    },
    invalidate: [qk.images(envId), qk.stacks(envId)],
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.containers(envId), exact: true }),
  })
  const action = useContainerAction(envId)
  const query = useQuery({
    queryKey: [...qk.containers(envId), containerId, 'detail'],
    queryFn: () => commands.getContainerDetail(envId, containerId),
    gcTime: 0,
  })
  const d = query.data
  const runningId = d?.state === 'running' ? d.id : undefined
  useEffect(() => {
    if (runningId) void queryClient.prefetchQuery(containerStatsOptions(envId, runningId))
  }, [queryClient, envId, runningId])
  const stacks = useQuery({
    queryKey: qk.stacks(envId),
    queryFn: () => commands.listStacks(envId),
    enabled: !!d?.stack && environment.capabilities.host_shell,
  })
  const stack = stacks.data?.find((s) => s.name === d?.stack)
  const [visited, setVisited] = useState<string[]>([])
  // The panels mount lazily. Keep their local state after the first visit.
  useEffect(() => {
    if (tab === 'terminal' && !runningId) return
    if (d && ['files', 'terminal'].includes(tab) && !visited.includes(tab)) setVisited([...visited, tab])
  }, [tab, d, runningId, visited])
  const back = () => {
    const filters = new URLSearchParams(params)
    filters.delete('tab')
    navigate(environmentPath(envId, 'containers') + (filters.size ? '?' + filters : ''))
  }
  const tabs = [
    ['overview', t('ui.workbench.overview'), LayoutGrid],
    ['logs', t('ui.containers.logs'), FileText],
    ['terminal', t('ui.containers.terminal'), Terminal],
    ['stats', t('ui.containers.stats'), BarChart2],
    ['files', t('ui.workbench.files'), Folder],
    ['inspect', t('ui.workbench.inspect'), ScanSearch],
  ] as const
  const refresh = <RefreshButton busy={query.isFetching} onClick={() => void query.refetch()} />
  const tabList = (
    <TabsList variant="line">
      {tabs.map(([id, label, Icon]) => (
        <TabsTrigger disabled={!d} key={id} value={id} className="px-2.5" title={label} aria-label={label}>
          <Icon />
          <span className="@max-2xl:hidden">{label}</span>
          {id === 'files' && filesDirty && (
            <span className="size-1.5 rounded-full bg-amber-500" title={t('ui.common.unsaved')} />
          )}
        </TabsTrigger>
      ))}
    </TabsList>
  )
  const activeTab = tabs.find(([id]) => id === tab)?.[0] ?? 'overview'
  const tabsProps = {
    value: activeTab,
    onValueChange: (value: unknown) => setTab(typeof value === 'string' && value !== 'overview' ? value : ''),
    className: '@container min-h-0 flex-1 gap-0',
  }
  if (!d)
    return (
      <PageShell>
        <Tabs {...tabsProps}>
          <EntityHero
            tabs={query.isPending && tabList}
            backLabel={t('ui.containers.title')}
            onBack={back}
            title={<span title={containerId}>{query.isPending ? containerId.slice(0, 12) : containerId}</span>}
            actions={refresh}
          />
          <PageContent className="text-sm">{query.error ? getErrorMessage(query.error) : <LoadingState />}</PageContent>
        </Tabs>
      </PageShell>
    )
  const busy = action.isPending || update.isPending
  const canStop = canStopContainer(d.state)
  const primaryAction = canStop ? 'stop' : 'start'
  const availableUpdate = hasUpdate(updates, d.image)
  const inactive = <EmptyState title={t('ui.workbench.requiresRunning')} />
  const force = shouldForceRemoveContainer(d.state)
  return (
    <PageShell>
      <Tabs {...tabsProps}>
        <EntityHero
          title={d.name}
          backLabel={t('ui.containers.title')}
          onBack={back}
          status={
            <>
              <ContainerStateBadge state={d.state} plain />
              {d.health_status === 'unhealthy' && <ToneBadge tone="danger">{t('ui.containers.unhealthy')}</ToneBadge>}
              {availableUpdate && <ToneBadge tone="warning">{t('ui.images.hasUpdate')}</ToneBadge>}
            </>
          }
          actions={
            <>
              <ButtonGroup aria-label={d.name}>
                <ToolbarButton
                  icon={canStop ? Square : Play}
                  label={t(canStop ? 'ui.containers.stop' : 'ui.containers.start')}
                  busy={action.isPending && action.variables.action === primaryAction}
                  disabled={busy || d.state === 'paused' || d.state === 'removing'}
                  onClick={() => action.mutate({ containerId, action: primaryAction })}
                />
                <ToolbarButton
                  icon={RotateCcw}
                  label={t('ui.containers.restart')}
                  disabled={busy || d.state === 'removing'}
                  busy={action.isPending && action.variables.action === 'restart'}
                  onClick={() => action.mutate({ containerId, action: 'restart' })}
                />
              </ButtonGroup>
              <ButtonGroup aria-label={t('ui.common.actions')}>
                {availableUpdate && (
                  <ToolbarButton
                    icon={ArrowDownToLine}
                    label={t('ui.images.recreate')}
                    busy={update.isPending}
                    disabled={busy || filesDirty}
                    onClick={() =>
                      update.mutate(undefined, {
                        onSuccess: (id) => navigate(environmentPath(envId, 'containers', id), { replace: true }),
                      })
                    }
                  />
                )}
                <ToolbarButton
                  icon={Pencil}
                  label={t('ui.workbench.recreate')}
                  disabled={busy || filesDirty}
                  onClick={() => openEditor({ mode: 'recreate', containerId })}
                />
                <ToolbarButton
                  iconOnly
                  icon={Copy}
                  label={t('ui.workbench.duplicate')}
                  disabled={busy || filesDirty}
                  onClick={() => openEditor({ mode: 'duplicate', containerId })}
                />
              </ButtonGroup>
              <ToolbarButton
                iconOnly
                icon={Trash2}
                label={t('ui.common.delete')}
                variant="outline"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={busy || filesDirty}
                onClick={() => setRemove(true)}
              />
              {refresh}
            </>
          }
          tabs={tabList}
        />
        <PageContent bleed className="bg-card">
          <TabsContent value="overview" className="min-h-0 overflow-auto">
            <Overview d={d} environment={environment} stackId={stack?.id} />
          </TabsContent>
          <TabsContent value="logs" className="min-h-0">
            <ContainerLogsView envId={envId} containerId={containerId} containerName={d.name} />
          </TabsContent>
          <TabsContent value="terminal" className="min-h-0" keepMounted={!!runningId && visited.includes('terminal')}>
            {runningId ? <TerminalPanel envId={envId} containerId={containerId} /> : inactive}
          </TabsContent>
          <TabsContent value="stats" className="min-h-0 overflow-auto">
            {runningId ? (
              <Suspense fallback={<LoadingState label={t('ui.stats.loading')} />}>
                <Stats envId={envId} containerId={runningId} />
              </Suspense>
            ) : (
              inactive
            )}
          </TabsContent>
          <TabsContent value="inspect" className="min-h-0">
            <Inspect json={d.raw_inspect_json} />
          </TabsContent>
          <TabsContent value="files" className="min-h-0 min-w-0" keepMounted={visited.includes('files')}>
            <FileBrowser
              active={activeTab === 'files'}
              envId={envId}
              target={containerId}
              volume={false}
              onDirtyChange={setFilesDirty}
            />
          </TabsContent>
        </PageContent>
      </Tabs>
      <ConfirmDialog
        open={remove}
        onOpenChange={setRemove}
        destructive
        title={t('ui.containers.deleteTitle')}
        description={t(force ? 'ui.containers.forceRemoveDesc' : 'ui.containers.removeDesc', { name: d.name })}
        confirmText={t(force ? 'ui.containers.forceRemove' : 'ui.common.delete')}
        onConfirm={() => action.mutate({ containerId, action: 'remove', force }, { onSuccess: back })}
      />
    </PageShell>
  )
}
