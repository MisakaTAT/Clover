import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useEngineEvents } from '@/shared/api/events/use-engine-events'
import { qk } from '@/shared/api/query-keys'

import type { DockerResource } from '@/types/app-bindings'

export function refreshKeys(envId: string, resources: DockerResource[]) {
  const keys = new Set<(id: string) => readonly string[]>([qk.dashboard])
  const affected = {
    container: [qk.images, qk.volumes, qk.containers, qk.stacks, qk.externalStacks, qk.topology],
    image: [qk.images],
    network: [qk.networks, qk.topology],
    volume: [qk.volumes, qk.topology],
  }
  for (const resource of resources) {
    for (const key of affected[resource]) keys.add(key)
  }
  return Array.from(keys, (key) => key(envId))
}

export function useDockerEventInvalidation(envId: string, enabled: boolean) {
  const qc = useQueryClient()

  const stream = useEngineEvents({
    envId,
    enabled,
    onRefresh: (resources) => {
      if (!resources.length) return
      const affected = new Set(refreshKeys(envId, resources).map((key) => key[2]))
      // Mark inactive lists stale, but refetch only mounted consumers. Skip sibling
      // lookups (stats, Git bindings, image updates) under the same key prefix.
      void qc.invalidateQueries({
        queryKey: qk.environment(envId),
        predicate: (query) => {
          const key = query.queryKey
          if (!affected.has(String(key[2]))) return false
          if (qc.getQueryCache().find({ queryKey: key, exact: true })?.getObserversCount() === 0) return false
          return (
            key.length === 3 ||
            ['detail', 'inspect'].includes(String(key[4])) ||
            (key[2] === 'stacks' && key.length === 4 && key[3] !== 'git-bindings')
          )
        },
        refetchType: 'active',
      })
    },
  })

  // 离开环境后事件不再更新资源，保留缓存并在下次进入时刷新。
  useEffect(() => {
    if (!enabled) return
    return () => {
      void qc.invalidateQueries({
        queryKey: qk.environment(envId),
        predicate: (query) => query.queryKey[2] !== 'access',
        refetchType: 'none',
      })
    }
  }, [qc, envId, enabled])

  return stream
}
