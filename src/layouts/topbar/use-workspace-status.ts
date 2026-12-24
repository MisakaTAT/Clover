import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { hashKey, subscribeToSnapshot, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { isProblemContainer } from '@/features/containers/lib/container-state'
import type { Container, DashboardSummary, DockerEngineInfo } from '@/types/app-bindings'

// Observe cached snapshots without fetching data or keeping inactive queries alive.
function useCachedState<T>(key: QueryKey) {
  const client = useQueryClient()
  const hash = hashKey(key)
  const subscribe = useCallback(
    (notify: () => void) =>
      // A query can be added while another component is rendering.
      subscribeToSnapshot(
        (listener) =>
          client.getQueryCache().subscribe(({ query, type }) => {
            if (query.queryHash === hash && (type === 'updated' || type === 'removed' || type === 'added')) listener()
          }),
        notify
      ),
    [client, hash]
  )
  return useSyncExternalStore(subscribe, () => client.getQueryState<T>(key))
}

export function useWorkspaceStatus(id: string) {
  const containers = useCachedState<Container[]>(qk.containers(id))
  const dashboard = useCachedState<DashboardSummary>(qk.dashboard(id))
  const access = useCachedState<DockerEngineInfo>(qk.dockerAccess(id))
  // Container and engine updates arrive independently. Prefer the freshest source for each.
  const count = useMemo(() => {
    if (dashboard?.data && dashboard.dataUpdatedAt >= (containers?.dataUpdatedAt ?? 0))
      return dashboard.data.problem_count
    return containers?.data?.filter(isProblemContainer).length ?? 0
  }, [dashboard, containers])
  const engine =
    dashboard?.data?.info && dashboard.dataUpdatedAt >= (access?.dataUpdatedAt ?? 0)
      ? dashboard.data.info
      : access?.data
  return { count, warnings: engine?.warning_details ?? [] }
}
