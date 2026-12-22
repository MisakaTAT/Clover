import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useEngineEvents } from '@/shared/api/events/use-engine-events'
import { qk } from '@/shared/api/query-keys'

import type { DockerResource } from '@/types/app-bindings'

export function refreshKeys(envId: string, resources: DockerResource[]) {
  const keys = new Set<(id: string) => readonly string[]>([qk.dockerAccess, qk.dashboard])
  const affected = {
    container: [qk.containers, qk.stacks, qk.externalStacks, qk.topology],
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

  const { events, status, clearEvents } = useEngineEvents({
    envId,
    enabled,
    onRefresh: (resources) => {
      for (const queryKey of refreshKeys(envId, resources)) void qc.invalidateQueries({ queryKey })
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

  return { events, status, clearEvents }
}
