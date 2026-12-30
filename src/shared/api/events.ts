import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useEngineEvents } from '@/shared/api/events/use-engine-events'
import { qk } from '@/shared/api/query-keys'
import { clearContainerReadings } from '@/shared/api/recent-metrics'

import { events, type DockerResource } from '@/types/app-bindings'

export function refreshKeys(envId: string, resources: DockerResource[]) {
  const keys = new Set<(id: string) => readonly string[]>()
  const affected = {
    container: [qk.dashboard, qk.images, qk.volumes, qk.containers, qk.stacks, qk.topology, qk.networks],
    image: [qk.dashboard, qk.images, qk.dockerDiskUsage],
    network: [qk.networks, qk.topology, qk.containers, qk.dashboard],
    volume: [qk.volumes, qk.topology, qk.dockerDiskUsage, qk.dashboard],
  }
  for (const resource of resources) {
    for (const key of affected[resource]) keys.add(key)
  }
  return Array.from(keys, (key) => key(envId))
}

export function useImageUpdateEvents() {
  const client = useQueryClient()
  useEffect(() => {
    let disposed = false
    const subscription = events.imageUpdatesChanged.listen(({ payload }) => {
      if (disposed) return
      const filters = { queryKey: qk.imageUpdates(payload.env_id) }
      // An initial SQLite read might still be returning the previous snapshot.
      void client.cancelQueries(filters).then(() => {
        if (!disposed) void client.invalidateQueries(filters)
      })
    })
    void subscription.catch((error) => console.error('Image update subscription failed', error))
    return () => {
      disposed = true
      void subscription.then(
        (off) => off(),
        () => {}
      )
    }
  }, [client])
}

export function useDockerEventInvalidation(envId: string, enabled: boolean) {
  const qc = useQueryClient()

  const stream = useEngineEvents({
    envId,
    enabled,
    onReconnect: () => void qc.invalidateQueries({ queryKey: [...qk.environment(envId), 'files'] }),
    onEvent: ({ event_type, action, actor_id }) => {
      // Browsing a volume creates mount/unmount events through the temporary helper itself.
      if (event_type === 'volume' && actor_id && ['create', 'destroy'].includes(action)) {
        void qc.invalidateQueries({ queryKey: qk.volumeFiles(envId, actor_id) })
      }
      if (
        event_type === 'container' &&
        actor_id &&
        ['start', 'stop', 'die', 'restart', 'destroy', 'pause', 'unpause'].includes(action)
      ) {
        clearContainerReadings(qc, envId, [actor_id])
      }
    },
    onRefresh: (resources) => {
      if (!resources.length) return
      // TanStack reuses an unfinished first fetch on invalidation. Its snapshot
      // can predate a pull or a reconnect, so discard that request first.
      if (resources.includes('image')) {
        void qc.cancelQueries({
          queryKey: qk.images(envId),
          fetchStatus: 'fetching',
          predicate: ({ queryKey, state }) =>
            state.data === undefined && (queryKey.length === 3 || queryKey[3] === 'updates'),
        })
      }
      const affected = new Set(refreshKeys(envId, resources).map((key) => key[2]))
      // Mark cached views stale too. Only active views should refetch immediately.
      void qc.invalidateQueries({
        queryKey: qk.environment(envId),
        predicate: (query) => {
          const key = query.queryKey
          if (!affected.has(String(key[2]))) return false
          return (
            key.length === 3 ||
            (key[2] === 'images' && key[3] === 'updates' && resources.includes('image')) ||
            ['detail', 'inspect'].includes(String(key[4])) ||
            (key[2] === 'containers' && key[3] === 'restart-counts') ||
            (key[2] === 'stacks' && key.length === 4 && key[3] !== 'git-bindings')
          )
        },
        refetchType: 'active',
      })
    },
  })

  // 离开工作区时丢弃本次会话的监控曲线，其余资源保留到下次进入时刷新。
  const activeEnv = useRef<string | null>(null)
  useEffect(() => {
    if (!enabled) return
    activeEnv.current = envId
    return () => {
      activeEnv.current = null
      // StrictMode remounts the same workspace before this runs. Prefetches have no observers.
      queueMicrotask(() => {
        if (activeEnv.current === envId) return
        qc.removeQueries({
          queryKey: qk.environment(envId),
          type: 'inactive',
          predicate: ({ queryKey }) => queryKey[2] === 'host-metrics' || queryKey[4] === 'stats-history',
        })
        void qc.invalidateQueries({
          queryKey: qk.environment(envId),
          predicate: (query) => query.queryKey[2] !== 'access',
          refetchType: 'none',
        })
      })
    }
  }, [qc, envId, enabled])

  return stream
}
