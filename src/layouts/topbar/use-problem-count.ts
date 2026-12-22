import { useCallback, useSyncExternalStore } from 'react'
import { hashKey, useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { isProblemContainer } from '@/features/containers/lib/container-state'
import type { Container, DashboardSummary } from '@/types/app-bindings'

// Observe the existing snapshots without mounting queries or keeping inactive data alive.
export function useProblemCount(id: string) {
  const client = useQueryClient()
  const subscribe = useCallback(
    (notify: () => void) => {
      const sources = [hashKey(qk.containers(id)), hashKey(qk.dashboard(id))]
      return client.getQueryCache().subscribe(({ query, type }) => {
        if ((type === 'updated' || type === 'removed' || type === 'added') && sources.includes(query.queryHash))
          notify()
      })
    },
    [client, id]
  )
  return useSyncExternalStore(subscribe, () => {
    const containers = client.getQueryState<Container[]>(qk.containers(id))
    const dashboard = client.getQueryState<DashboardSummary>(qk.dashboard(id))
    // Use the newest source so a stale count doesn't survive a recovery or get counted twice.
    if (dashboard?.data && dashboard.dataUpdatedAt >= (containers?.dataUpdatedAt ?? 0)) {
      return dashboard.data.problem_containers.length
    }
    return containers?.data?.filter(isProblemContainer).length ?? 0
  })
}
