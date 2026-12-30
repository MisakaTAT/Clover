import { LoadingState } from '@/shared/components/loading-state'
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { hostMetricsOptions } from '@/shared/api/metrics'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { DraftSaveEnabled } from '@/shared/hooks/use-request-leave'
import { useLocation } from 'wouter'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useDockerAccess } from '@/features/engine/api/use-docker-access'
import { useDockerEventInvalidation } from '@/shared/api/events'
import { getErrorCode } from '@/shared/lib/errors'
import { formatNowTime } from '@/shared/lib/datetime'
import { APP_PATHS, environmentPath, type EnvironmentRoute } from '@/shared/lib/app-router'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { EventStatusContext } from '@/pages/workspace/event-status-context'

const ContainerDetailPage = lazy(() =>
  import('@/features/containers/ui/container-detail-page').then((m) => ({ default: m.ContainerDetailPage }))
)
const ContainerPanel = lazy(() => import('@/features/containers/ui/container-panel'))
const SecurityPage = lazy(() =>
  import('@/features/security/ui/security-page').then((m) => ({ default: m.SecurityPage }))
)
const ImagePanel = lazy(() => import('@/features/images/ui/image-panel'))
const TopologyPanel = lazy(() => import('@/features/topology/ui/topology-panel'))
const NetworkPanel = lazy(() => import('@/features/networks/ui/network-panel'))
const VolumePanel = lazy(() => import('@/features/volumes/ui/volume-panel'))
const EnvironmentOverview = lazy(() => import('@/features/engine/ui/environment-overview'))
const DockerManagePanel = lazy(() => import('@/features/engine/ui/docker-manage-panel'))
const EventPanel = lazy(() => import('@/features/events/ui/event-panel'))
const AppStore = lazy(() => import('@/pages/app-store'))
const DockerAccessGuide = lazy(() =>
  import('@/pages/workspace/docker-access-guide').then((m) => ({ default: m.DockerAccessGuide }))
)
const StackListPage = lazy(() =>
  import('@/features/stacks/ui/stack-list-page').then((m) => ({ default: m.StackListPage }))
)
const StackDetailPage = lazy(() =>
  import('@/features/stacks/ui/stack-detail-page').then((m) => ({ default: m.StackDetailPage }))
)
const CreateStackPage = lazy(() => import('@/features/stacks/ui/create-stack-page'))

const RunContainerPage = lazy(() => import('@/features/containers/ui/run-container/run-container-page'))

interface WorkspaceProps {
  environment: Environment
  route: EnvironmentRoute
  children: ReactNode
}

export default function Workspace({ environment, route, children }: WorkspaceProps) {
  const docker = useDockerAccess(environment.id)
  const eventsEnabled = docker.ok && route.section !== 'templates' && route.section !== 'terminal'
  const stream = useDockerEventInvalidation(environment.id, eventsEnabled)
  const client = useQueryClient()
  const canSample = docker.ok && environment.capabilities.host_shell
  useEffect(() => {
    if (canSample) void client.prefetchQuery(hostMetricsOptions(environment.id))
  }, [client, environment.id, canSample])
  return (
    <EventStatusContext.Provider value={eventsEnabled ? stream.status : null}>
      {children}
      {route.section !== 'terminal' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<LoadingState />}>
            <WorkspaceContent environment={environment} route={route} docker={docker} stream={stream} />
          </Suspense>
        </div>
      )}
    </EventStatusContext.Provider>
  )
}

function WorkspaceEvents({ envId, stream }: { envId: string; stream: ReturnType<typeof useDockerEventInvalidation> }) {
  const events = useSyncExternalStore(stream.history.subscribe, stream.history.getSnapshot)
  return (
    <EventPanel
      envId={envId}
      events={events}
      status={stream.status}
      onClear={stream.clearEvents}
      onPause={stream.history.pause}
      onResume={stream.history.resume}
      getUnseenCount={stream.history.getUnseenCount}
      subscribeUnseen={stream.history.subscribeUnseen}
    />
  )
}

function WorkspaceContent({
  environment,
  route,
  docker,
  stream,
}: {
  environment: Environment
  route: EnvironmentRoute
  docker: ReturnType<typeof useDockerAccess>
  stream: ReturnType<typeof useDockerEventInvalidation>
}) {
  const { id, connection, capabilities } = environment
  const { t } = useTranslation()
  const [path, navigate] = useLocation()
  const [readyPath, setReadyPath] = useState(docker.ok ? path : null)
  if (docker.ok && readyPath !== path) setReadyPath(path)
  if (!docker.ok && readyPath !== null && readyPath !== path) setReadyPath(null)
  const { section, detailId } = route
  if (section === 'templates') return <AppStore environment={environment} />
  if (docker.status === 'checking') return <LoadingState />
  if (docker.status !== 'ok' && (section === 'dashboard' || !docker.info || readyPath !== path)) {
    return (
      <DockerAccessGuide
        status={getErrorCode(docker.error).startsWith('ssh.') ? 'ssh_error' : docker.status}
        connection={connection}
        error={docker.error}
        retryAt={docker.retryAt}
        retrying={docker.retrying}
        timeoutSeconds={docker.timeoutSeconds}
        manualRetry={docker.manualRetry}
        onRestartRetry={docker.restartRetry}
        onRetry={() => void docker.recheck(true)}
        onManage={() => navigate(APP_PATHS.environments)}
        onOpenTerminal={
          canOpenSection('terminal', environment) ? () => navigate(environmentPath(id, 'terminal')) : undefined
        }
      />
    )
  }
  if (section === 'dashboard') {
    return (
      <EnvironmentOverview
        envId={id}
        canMonitorHost={capabilities.host_shell}
        canConfigureEngine={capabilities.daemon_config}
      />
    )
  }
  // Keep the editor and its navigation guard mounted through a failed background probe.
  const retryNote = docker.retryAt ? t('ui.accessGuide.retryAt', { time: formatNowTime(docker.retryAt) }) : undefined
  return (
    <DraftSaveEnabled value={docker.ok}>
      {!docker.ok && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-2 text-sm text-destructive">
          <span>{[t('ui.accessGuide.failedTitle'), retryNote].filter(Boolean).join(' · ')}</span>
          <Button variant="outline" size="sm" onClick={() => void docker.recheck(true)}>
            {t('ui.workspace.recheck')}
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden" inert={!docker.ok}>
        {section === 'stacks' &&
          (route.stackEditor ? (
            <CreateStackPage key={id + ':new'} envId={id} isLocal={environment.connection.kind === 'local'} />
          ) : detailId ? (
            <StackDetailPage key={detailId} environment={environment} envId={id} stackId={detailId} />
          ) : (
            <StackListPage environment={environment} />
          ))}
        {section === 'containers' &&
          (route.editor ? (
            <RunContainerPage
              key={route.editor.mode + ':' + route.editor.containerId}
              envId={id}
              editor={route.editor}
            />
          ) : detailId ? (
            <ContainerDetailPage key={id + ':' + detailId} environment={environment} containerId={detailId} />
          ) : (
            <ContainerPanel envId={id} canManageStacks={capabilities.host_shell} />
          ))}
        {section === 'images' && <ImagePanel key={id} envId={id} />}
        {section === 'security' && <SecurityPage key={id} envId={id} />}
        {section === 'topology' && <TopologyPanel key={id} envId={id} />}
        {section === 'networks' && <NetworkPanel key={id} envId={id} detailId={detailId} />}
        {section === 'volumes' && <VolumePanel key={id} envId={id} detailId={detailId} />}
        {section === 'engine' && <DockerManagePanel envId={id} />}
        {section === 'events' && <WorkspaceEvents envId={id} stream={stream} />}
      </div>
    </DraftSaveEnabled>
  )
}
