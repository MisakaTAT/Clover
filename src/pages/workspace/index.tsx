import { LoadingState } from '@/shared/components/loading-state'
import { useDeferredValue, useSyncExternalStore, type ReactNode } from 'react'
import { ContainerDetailPage } from '@/features/containers/ui/container-detail-page'
import { useLocation } from 'wouter'
import type { Environment } from '@/features/environments/model/environment-schema'
import ContainerPanel from '@/features/containers/ui/container-panel'
import { SecurityPage } from '@/features/security/ui/security-page'
import ImagePanel from '@/features/images/ui/image-panel'
import TopologyPanel from '@/features/topology/ui/topology-panel'
import NetworkPanel from '@/features/networks/ui/network-panel'
import VolumePanel from '@/features/volumes/ui/volume-panel'
import EnvironmentOverview from '@/features/engine/ui/environment-overview'
import DockerManagePanel from '@/features/engine/ui/docker-manage-panel'
import EventPanel from '@/features/events/ui/event-panel'
import { useDockerAccess } from '@/features/engine/api/use-docker-access'
import { useDockerEventInvalidation } from '@/shared/api/events'
import { getErrorCode } from '@/shared/lib/errors'
import { APP_PATHS, environmentPath, type EnvironmentRoute } from '@/shared/lib/app-router'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { EventStatusContext } from '@/pages/workspace/event-status-context'
import AppStore from '@/pages/app-store'
import { DockerAccessGuide } from '@/pages/workspace/docker-access-guide'
import { StackListPage } from '@/features/stacks/ui/stack-list-page'
import { StackDetailPage } from '@/features/stacks/ui/stack-detail-page'

interface WorkspaceProps {
  environment: Environment
  route: EnvironmentRoute | null
  children: ReactNode
}

export default function Workspace({ environment, route, children }: WorkspaceProps) {
  const docker = useDockerAccess(environment.id)
  const stream = useDockerEventInvalidation(environment.id, docker.ok)
  return (
    <EventStatusContext.Provider value={docker.ok ? stream.status : null}>
      {children}
      {route && route.section !== 'terminal' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <WorkspaceContent environment={environment} route={route} docker={docker} stream={stream} />
        </div>
      )}
    </EventStatusContext.Provider>
  )
}

// Commit navigation first. A superseded section never mounts a stale list or consumes its URL intent.
function ResourcePanel({ children }: { children: ReactNode }) {
  const ready = useDeferredValue(true, false)
  return ready ? children : <LoadingState />
}

function WorkspaceEvents({ stream }: { stream: ReturnType<typeof useDockerEventInvalidation> }) {
  const events = useSyncExternalStore(stream.history.subscribe, stream.history.getSnapshot)
  return <EventPanel events={events} status={stream.status} onClear={stream.clearEvents} />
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
  const [, navigate] = useLocation()
  const { section, detailId } = route
  if (section === 'templates') return <AppStore environment={environment} />
  if (docker.status === 'checking') return <LoadingState />
  if (docker.status !== 'ok') {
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
  return (
    <>
      {section === 'dashboard' && (
        <EnvironmentOverview envId={id} engine={docker.info} canConfigureEngine={capabilities.daemon_config} />
      )}
      {section === 'stacks' &&
        (detailId ? (
          <StackDetailPage key={detailId} envId={id} stackId={detailId} />
        ) : (
          <StackListPage environment={environment} />
        ))}
      {section === 'containers' &&
        (detailId ? (
          <ContainerDetailPage key={id + ':' + detailId} environment={environment} containerId={detailId} />
        ) : (
          <ResourcePanel>
            <ContainerPanel envId={id} />
          </ResourcePanel>
        ))}
      {section === 'images' && (
        <ResourcePanel>
          <ImagePanel envId={id} />
        </ResourcePanel>
      )}
      {section === 'security' && <SecurityPage key={id} envId={id} />}
      {section === 'topology' && <TopologyPanel envId={id} />}
      {section === 'networks' && (
        <ResourcePanel>
          <NetworkPanel envId={id} detailId={detailId} />
        </ResourcePanel>
      )}
      {section === 'volumes' && (
        <ResourcePanel>
          <VolumePanel envId={id} detailId={detailId} />
        </ResourcePanel>
      )}
      {section === 'engine' && <DockerManagePanel envId={id} />}
      {section === 'events' && <WorkspaceEvents stream={stream} />}
    </>
  )
}
