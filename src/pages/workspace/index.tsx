import { LoadingState } from '@/shared/components/loading-state'
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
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
import { APP_PATHS, environmentPath, type EnvironmentRoute } from '@/shared/lib/app-router'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { EventStatusContext } from '@/pages/workspace/event-status-context'

const eagerModules =
  import.meta.env.MODE === 'test'
    ? await Promise.all([
        import('@/features/containers/ui/container-detail-page'),
        import('@/features/containers/ui/container-panel'),
        import('@/features/security/ui/security-page'),
        import('@/features/images/ui/image-panel'),
        import('@/features/topology/ui/topology-panel'),
        import('@/features/networks/ui/network-panel'),
        import('@/features/volumes/ui/volume-panel'),
        import('@/features/engine/ui/environment-overview'),
        import('@/features/engine/ui/docker-manage-panel'),
        import('@/features/events/ui/event-panel'),
        import('@/pages/app-store'),
        import('@/pages/workspace/docker-access-guide'),
        import('@/features/stacks/ui/stack-list-page'),
        import('@/features/stacks/ui/stack-detail-page'),
        import('@/features/containers/ui/run-container/run-container-page'),
      ])
    : null
// Components in this route table intentionally have different prop shapes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lazyOrEager = <T extends ComponentType<any>>(eager: T | undefined, load: () => Promise<{ default: T }>) =>
  eager ?? lazy(load)
const ContainerDetailPage = lazyOrEager(eagerModules?.[0].ContainerDetailPage, () =>
  import('@/features/containers/ui/container-detail-page').then((m) => ({ default: m.ContainerDetailPage }))
)
const ContainerPanel = lazyOrEager(eagerModules?.[1].default, () => import('@/features/containers/ui/container-panel'))
const SecurityPage = lazyOrEager(eagerModules?.[2].SecurityPage, () =>
  import('@/features/security/ui/security-page').then((m) => ({ default: m.SecurityPage }))
)
const ImagePanel = lazyOrEager(eagerModules?.[3].default, () => import('@/features/images/ui/image-panel'))
const TopologyPanel = lazyOrEager(eagerModules?.[4].default, () => import('@/features/topology/ui/topology-panel'))
const NetworkPanel = lazyOrEager(eagerModules?.[5].default, () => import('@/features/networks/ui/network-panel'))
const VolumePanel = lazyOrEager(eagerModules?.[6].default, () => import('@/features/volumes/ui/volume-panel'))
const EnvironmentOverview = lazyOrEager(
  eagerModules?.[7].default,
  () => import('@/features/engine/ui/environment-overview')
)
const DockerManagePanel = lazyOrEager(
  eagerModules?.[8].default,
  () => import('@/features/engine/ui/docker-manage-panel')
)
const EventPanel = lazyOrEager(eagerModules?.[9].default, () => import('@/features/events/ui/event-panel'))
const AppStore = lazyOrEager(eagerModules?.[10].default, () => import('@/pages/app-store'))
const DockerAccessGuide = lazyOrEager(eagerModules?.[11].DockerAccessGuide, () =>
  import('@/pages/workspace/docker-access-guide').then((m) => ({ default: m.DockerAccessGuide }))
)
const StackListPage = lazyOrEager(eagerModules?.[12].StackListPage, () =>
  import('@/features/stacks/ui/stack-list-page').then((m) => ({ default: m.StackListPage }))
)
const StackDetailPage = lazyOrEager(eagerModules?.[13].StackDetailPage, () =>
  import('@/features/stacks/ui/stack-detail-page').then((m) => ({ default: m.StackDetailPage }))
)

const RunContainerPage = lazyOrEager(
  eagerModules?.[14].default,
  () => import('@/features/containers/ui/run-container/run-container-page')
)

interface WorkspaceProps {
  environment: Environment
  route: EnvironmentRoute | null
  children: ReactNode
}

export default function Workspace({ environment, route, children }: WorkspaceProps) {
  const docker = useDockerAccess(environment.id)
  const stream = useDockerEventInvalidation(environment.id, docker.ok)
  const client = useQueryClient()
  const canSample = docker.ok && environment.capabilities.host_shell
  useEffect(() => {
    if (canSample) void client.prefetchQuery(hostMetricsOptions(environment.id))
  }, [client, environment.id, canSample])
  return (
    <EventStatusContext.Provider value={docker.ok ? stream.status : null}>
      {children}
      {route && route.section !== 'terminal' && (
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
      getLatestEvents={stream.history.getSnapshot}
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
  useEffect(() => {
    setReadyPath((last) => (docker.ok || last === path ? path : null))
  }, [docker.ok, path])
  const { section, detailId } = route
  if (section === 'templates') return <AppStore environment={environment} />
  if (docker.status === 'checking') return <LoadingState />
  if (docker.status !== 'ok' && (!docker.info || readyPath !== path)) {
    return (
      <DockerAccessGuide
        status={getErrorCode(docker.error).startsWith('ssh.') ? 'ssh_error' : docker.status}
        connection={connection}
        error={docker.error}
        onRetry={() => void docker.recheck(true)}
        onManage={() => navigate(APP_PATHS.environments)}
        onOpenTerminal={
          canOpenSection('terminal', environment) ? () => navigate(environmentPath(id, 'terminal')) : undefined
        }
      />
    )
  }
  // Keep the editor and its navigation guard mounted through a failed background probe.
  return (
    <DraftSaveEnabled value={docker.ok}>
      {!docker.ok && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-2 text-sm text-destructive">
          {t('ui.accessGuide.failedTitle')}
          <Button variant="outline" size="sm" onClick={() => void docker.recheck(true)}>
            {t('ui.workspace.recheck')}
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden" inert={!docker.ok}>
        {section === 'dashboard' && (
          <EnvironmentOverview
            envId={id}
            engine={docker.info}
            canMonitorHost={capabilities.host_shell}
            canConfigureEngine={capabilities.daemon_config}
          />
        )}
        {section === 'stacks' &&
          (detailId ? (
            <StackDetailPage key={detailId} envId={id} stackId={detailId} />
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
            <ContainerPanel envId={id} />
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
