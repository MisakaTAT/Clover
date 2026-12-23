import { queryOptions } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'

const firstInterval = 500
const liveInterval = 2_000

// Share prefetches with the mounted view and keep recent results between visits.
// Only an active observer polls. An unavailable counter must never cause a fast loop.
const liveMetricsOptions = {
  staleTime: firstInterval,
  gcTime: 10_000,
  refetchOnWindowFocus: true,
  retry: false,
} as const

// Count time already spent on the overview towards the second reading.
function nextInterval(awaitingDelta: boolean | undefined, updatedAt: number) {
  if (!awaitingDelta) return liveInterval
  const remaining = firstInterval - (Date.now() - updatedAt)
  return remaining > 0 ? remaining : liveInterval
}

export function containerStatsOptions(envId: string, containerId: string) {
  return queryOptions({
    ...liveMetricsOptions,
    queryKey: qk.statsHistory(envId, containerId),
    queryFn: () => commands.getContainerStatsHistory(envId, containerId),
    refetchInterval: ({ state }) => {
      const point = state.data?.[state.data.length - 1]
      return nextInterval(state.status === 'success' && point?.awaiting_delta, state.dataUpdatedAt)
    },
  })
}

export function hostMetricsOptions(envId: string) {
  return queryOptions({
    ...liveMetricsOptions,
    queryKey: qk.hostMetrics(envId),
    queryFn: () => commands.getHostMetrics(envId),
    refetchInterval: ({ state }) => {
      if (state.status === 'error' || state.data === null) return 30_000
      return nextInterval(state.data?.awaiting_delta, state.dataUpdatedAt)
    },
  })
}
