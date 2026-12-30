import { useOpenContainerEditor } from '@/features/containers/ui/run-container/use-open-container-editor'
import { Overview } from '@/features/containers/ui/container-overview'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useImageCheck, useImageUpdates, useLocalImageIds } from '@/features/images/api/use-image-updates'
import { Channel } from '@tauri-apps/api/core'
import { useStacks } from '@/features/stacks/api/use-stacks'
import { deploymentBadges, pendingImage, imageUpdateKey } from '@/features/images/lib/image-updates'
import { ImageTaskDialog } from '@/features/images/ui/image-task-dialog'
import { ContainerUpdateProgress } from '@/features/containers/ui/container-update-progress'
import { isActive, trackTask, useTasks } from '@/features/tasks/model/tasks'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useMutation } from '@tanstack/react-query'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BarChart2,
  Ellipsis,
  FileText,
  Folder,
  LayoutGrid,
  Pause,
  Play,
  CircleArrowUp,
  ListChecks,
  ListTree,
  RotateCw,
  ScanSearch,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react'
import type { Environment } from '@/features/environments/model/environment-schema'
import { FileBrowser } from '@/features/files/ui/file-browser'
import TerminalPanel from '@/features/terminal/ui/terminal-panel'
import { commands, type ContainerUpdateStep } from '@/types/app-bindings'
import { containerStatsOptions } from '@/shared/api/metrics'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { detailSource } from '@/shared/lib/workspace-nav'
import { environmentPath } from '@/shared/lib/app-router'
import {
  toast,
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
import { ContainerInspect } from '@/features/containers/ui/container-inspect'
import { ContainerProcesses } from '@/features/containers/ui/container-processes'
import { ContainerEditItems } from '@/features/containers/ui/container-actions-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/shared/ui/dropdown-menu'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/shared/components/tabs'
import { useContainerAction } from '@/features/containers/api/use-containers'
import { isActiveContainer, removeContainerPrompt } from '@/features/containers/lib/container-state'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { ContainerLogsView } from '@/features/containers/ui/container-logs-view'

const Stats = lazy(() => import('@/features/containers/ui/container-stats-view'))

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
  const local = useLocalImageIds(envId)
  const updates = useImageUpdates(envId, local.data)
  const check = useImageCheck(envId)
  const [confirmedImage, setConfirmedImage] = useState<string | null>()
  const [selectedUpdate, selectUpdate] = useState('')
  const tasks = useTasks()
  const activeUpdate = tasks.some(
    (task) => task.kind === 'container' && task.envId === envId && task.containerId === containerId && isActive(task)
  )
  const progress = tasks.find((task) => task.envId === envId && task.id === selectedUpdate)
  const update = useMutation({
    mutationFn: ({ name, image, localId }: { name: string; image: string; localId: string | null }) =>
      trackTask(
        envId,
        {
          kind: 'container',
          title: localId ? 'ui.images.apply' : 'ui.images.recreate',
          name,
          image,
          containerId,
          stages: [],
        },
        async (publish, id) => {
          selectUpdate(id)
          const stages: ContainerUpdateStep[] = []
          const output = new Channel<ContainerUpdateStep>((step) => {
            stages.push(step)
            publish({ stages: [...stages] })
          })
          return commands.updateContainer(envId, containerId, localId, output)
        }
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.containers(envId), exact: true })
      void queryClient.invalidateQueries({ queryKey: qk.images(envId) })
      void queryClient.invalidateQueries({ queryKey: qk.stacks(envId) })
    },
  })
  const action = useContainerAction(envId)
  const query = useQuery({
    queryKey: [...qk.containers(envId), containerId, 'detail'],
    queryFn: () => commands.getContainerDetail(envId, containerId),
    gcTime: 0,
  })
  const d = query.data
  const project = d?.labels['com.docker.compose.project'] || d?.stack
  const stacks = useStacks(envId, !!project && environment.capabilities.host_shell)
  const runningId = d?.state === 'running' ? d.id : undefined
  useEffect(() => {
    if (runningId) void queryClient.prefetchQuery(containerStatsOptions(envId, runningId))
  }, [queryClient, envId, runningId])
  const [visited, setVisited] = useState<string[]>([])
  // The panels mount lazily. Keep their local state after the first visit.
  if (d && (tab === 'files' || tab === 'logs' || (tab === 'terminal' && runningId)) && !visited.includes(tab))
    setVisited([...visited, tab])
  const source = detailSource(envId, params, 'container')
  const back = () => {
    if (source) return navigate(source.path)
    const filters = new URLSearchParams(params)
    filters.delete('tab')
    filters.delete('from')
    navigate(environmentPath(envId, 'containers') + (filters.size ? '?' + filters : ''))
  }
  const tabs = [
    ['overview', t('ui.workbench.overview'), LayoutGrid],
    ['logs', t('ui.containers.logs'), FileText],
    ['terminal', t('ui.containers.terminal'), Terminal],
    ['stats', t('ui.containers.stats'), BarChart2],
    ['processes', t('ui.containers.processes'), ListTree],
    ['files', t('ui.workbench.files'), Folder],
    ['inspect', t('ui.workbench.inspect'), ScanSearch],
  ] as const
  const refresh = (
    <RefreshButton
      busy={query.isFetching}
      onClick={() => {
        void query.refetch()
        void local.refetch()
        if (project && environment.capabilities.host_shell) void stacks.refetch()
      }}
    />
  )
  const tabList = (
    <TabsList variant="line" className="gap-4">
      {tabs.map(([id, label, Icon]) => (
        <TabsTrigger
          disabled={!d}
          key={id}
          value={id}
          className="px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0"
          title={label}
          aria-label={label}
        >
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
    onValueChange: (value: string) => setTab(value !== 'overview' ? value : ''),
    className: '@container min-h-0 flex-1 gap-0',
  }
  if (!d)
    return (
      <PageShell>
        <Tabs {...tabsProps}>
          <EntityHero
            tabs={query.isPending && tabList}
            title={<span title={containerId}>{query.isPending ? containerId.slice(0, 12) : containerId}</span>}
            actions={refresh}
          />
          <PageContent className="text-sm">{query.error ? getErrorMessage(query.error) : <LoadingState />}</PageContent>
        </Tabs>
      </PageShell>
    )
  const busy = action.isPending || update.isPending || activeUpdate
  const canStop = isActiveContainer(d.state)
  const primaryAction = d.state === 'paused' ? 'unpause' : canStop ? 'stop' : 'start'
  const imageStatus = updates?.get(imageUpdateKey(d.image))?.status
  const localId = pendingImage(d, local.data) ?? null
  const availableUpdate = !!localId || imageStatus === 'update_available'
  const label = t(localId ? 'ui.images.apply' : project ? 'ui.stacks.updateService' : 'ui.images.recreate')
  const openUpdate = () => {
    if (!project) return setConfirmedImage(localId)
    const stack = stacks.data?.find((s) => s.name === project)
    const service = d.labels['com.docker.compose.service']
    if (stacks.error) return toastAppError(stacks.error)
    if (!stack || !service || !d.labels['com.docker.compose.project']) {
      toast.error(t('backend.errors.container.compose_managed.message'))
      if (environment.capabilities.host_shell)
        navigate(environmentPath(envId, 'stacks') + (stack ? '/' + stack.id + '?tab=services' : ''))
      return
    }
    const next = new URLSearchParams({ tab: 'services', update: service, container: d.id.slice(0, 12) })
    navigate(environmentPath(envId, 'stacks', stack.id) + '?' + next)
  }
  const checkImage = () => check.check([d.image])
  const updateDisabled =
    busy ||
    filesDirty ||
    d.state === 'removing' ||
    check.checking ||
    (availableUpdate && (local.isFetching || stacks.isFetching))
  const inactive = <EmptyState title={t('ui.workbench.requiresRunning')} />
  return (
    <PageShell>
      <Tabs {...tabsProps}>
        <EntityHero
          title={d.name}
          status={
            <>
              <ContainerStateBadge state={d.state} status={d.status} plain />
              {localId && (
                <ToneBadge tone={deploymentBadges.pending.tone} className={deploymentBadges.pending.badgeClass}>
                  {t(deploymentBadges.pending.label)}
                </ToneBadge>
              )}
              {d.health_status === 'unhealthy' && <ToneBadge tone="danger">{t('ui.containers.unhealthy')}</ToneBadge>}
            </>
          }
          actions={
            <>
              <ButtonGroup aria-label={d.name}>
                <ToolbarButton
                  icon={canStop ? Square : Play}
                  label={t(`ui.containers.${primaryAction}`)}
                  busy={action.isPending && action.variables.action === primaryAction}
                  disabled={busy || d.state === 'removing'}
                  onClick={() => action.mutate({ containerId, action: primaryAction })}
                />
                {runningId && (
                  <ToolbarButton
                    icon={Pause}
                    label={t('ui.containers.pause')}
                    disabled={busy}
                    busy={action.isPending && action.variables.action === 'pause'}
                    onClick={() => action.mutate({ containerId, action: 'pause' })}
                  />
                )}
                {(canStop || d.state === 'paused') && (
                  <ToolbarButton
                    icon={RotateCw}
                    label={t('ui.containers.restart')}
                    disabled={busy}
                    busy={action.isPending && action.variables.action === 'restart'}
                    onClick={() => action.mutate({ containerId, action: 'restart' })}
                  />
                )}
              </ButtonGroup>
              <ButtonGroup aria-label={t('ui.common.actions')}>
                {availableUpdate ? (
                  <ToolbarButton
                    icon={CircleArrowUp}
                    className={
                      localId
                        ? '[&>svg]:text-amber-600 dark:[&>svg]:text-amber-400'
                        : '[&>svg]:text-emerald-600 dark:[&>svg]:text-emerald-400'
                    }
                    label={label}
                    busy={activeUpdate}
                    disabled={updateDisabled}
                    onClick={openUpdate}
                  />
                ) : (
                  imageStatus !== 'up_to_date' && (
                    <ToolbarButton
                      icon={ListChecks}
                      label={t('ui.images.check')}
                      busy={check.checking}
                      disabled={updateDisabled}
                      onClick={checkImage}
                    />
                  )
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger
                    data-slot="button"
                    disabled={busy || filesDirty || d.state === 'removing'}
                    render={<ToolbarButton iconOnly icon={Ellipsis} label={t('ui.common.moreActions')} />}
                  />
                  <DropdownMenuContent align="end" className="w-auto min-w-40">
                    {(availableUpdate || imageStatus === 'up_to_date') && (
                      <DropdownMenuItem disabled={updateDisabled} onClick={checkImage}>
                        <ListChecks />
                        {t('ui.images.check')}
                      </DropdownMenuItem>
                    )}
                    <ContainerEditItems compose={!!project} onEdit={(mode) => openEditor({ mode, containerId })} />
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setRemove(true)}>
                      <Trash2 />
                      {t('ui.common.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
              {refresh}
            </>
          }
          tabs={tabList}
        />
        <PageContent bleed className="bg-card">
          <TabsContent value="overview" className="min-h-0 overflow-auto">
            <Overview d={d} environment={environment} />
          </TabsContent>
          <TabsContent value="logs" className="min-h-0" keepMounted={visited.includes('logs')}>
            <ContainerLogsView
              active={activeTab === 'logs'}
              envId={envId}
              containerId={containerId}
              containerName={d.name}
            />
          </TabsContent>
          <TabsContent value="terminal" className="min-h-0" keepMounted={!!runningId && visited.includes('terminal')}>
            {runningId ? <TerminalPanel envId={envId} containerId={containerId} /> : inactive}
          </TabsContent>
          <TabsContent value="stats" className="min-h-0 overflow-x-hidden overflow-y-auto">
            {runningId ? (
              <Suspense fallback={<LoadingState label={t('ui.stats.loading')} />}>
                <Stats envId={envId} containerId={runningId} cpuLimit={d.cpu_quota_cores} memoryMb={d.memory_mb} />
              </Suspense>
            ) : (
              inactive
            )}
          </TabsContent>
          <TabsContent value="processes" className="min-h-0 overflow-hidden">
            {runningId ? (
              <ContainerProcesses envId={envId} containerId={runningId} active={activeTab === 'processes'} />
            ) : (
              inactive
            )}
          </TabsContent>
          <TabsContent value="inspect" className="min-h-0">
            <ContainerInspect json={d.raw_inspect_json} />
          </TabsContent>
          <TabsContent value="files" className="min-h-0 min-w-0" keepMounted={visited.includes('files')}>
            <FileBrowser
              active={activeTab === 'files'}
              envId={envId}
              target={{ kind: 'container', id: containerId }}
              onDirtyChange={setFilesDirty}
            />
          </TabsContent>
        </PageContent>
      </Tabs>
      <DialogPresence>
        {check.task && (
          <ImageTaskDialog task={check.task} checking={check.checking} close={check.close} retry={check.retry} />
        )}
      </DialogPresence>
      <DialogPresence>
        {progress?.kind === 'container' && progress.containerId === containerId && (
          <ContainerUpdateProgress task={progress} close={() => selectUpdate('')} />
        )}
      </DialogPresence>
      <ConfirmDialog
        open={!project && confirmedImage !== undefined && confirmedImage === localId && availableUpdate}
        onOpenChange={() => setConfirmedImage(undefined)}
        title={label + ' · ' + d.name}
        description={t(localId ? 'ui.containers.applyConfirm' : 'ui.containers.updateConfirm', { image: d.image })}
        extra={<p className="text-sm font-semibold">{t('ui.containers.updateStorage')}</p>}
        confirmText={label}
        onConfirm={() => {
          if (project || updateDisabled || !availableUpdate || confirmedImage !== localId) return
          update.mutate(
            { name: d.name, image: d.image, localId },
            {
              onSuccess: (id) =>
                navigate(environmentPath(envId, 'containers', id) + (params.size ? '?' + params : ''), {
                  replace: true,
                }),
            }
          )
        }}
      />
      <ConfirmDialog
        open={remove}
        onOpenChange={setRemove}
        destructive
        {...removeContainerPrompt(t, d.name, canStop)}
        onConfirm={() => action.mutate({ containerId, action: 'remove', force: canStop }, { onSuccess: back })}
      />
    </PageShell>
  )
}
