import { queryOptions } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { recordContainers } from '@/shared/api/recent-metrics'
import { commands, type ContainerInlineStats } from '@/types/app-bindings'

const firstIntervalMs = 500
const metricsGcMs = 10_000
const unavailableHostIntervalMs = 30_000
const liveIntervalMs = 2_000
const inlineIntervalMs = 4_000

// Share prefetches with the mounted view and keep recent results between visits.
// Only an active observer polls. An unavailable counter must never cause a fast loop.
const liveMetricsOptions = {
  staleTime: firstIntervalMs,
  gcTime: metricsGcMs,
  refetchOnWindowFocus: true,
  retry: false,
} as const

// Count time already spent on the overview towards the second reading.
function nextInterval(awaitingDelta: boolean | undefined, updatedAt: number, interval = liveIntervalMs) {
  if (!awaitingDelta) return interval
  const remaining = firstIntervalMs - (Date.now() - updatedAt)
  return remaining > 0 ? remaining : interval
}

export function inlineStatsOptions(envId: string, running: string[]) {
  return queryOptions<ContainerInlineStats[]>({
    queryKey: qk.inlineStats(envId, running),
    enabled: running.length > 0,
    gcTime: metricsGcMs,
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: ({ state }) => (state.data?.some((item) => item.awaiting_delta) ? firstIntervalMs : inlineIntervalMs),
    queryFn: async ({ client, queryKey, signal }) => {
      const previous = client.getQueryState<ContainerInlineStats[]>(queryKey)
      const pending = previous?.data?.filter((item) => item.awaiting_delta).map((item) => item.container_id)
      const followUp =
        pending?.length && previous && !previous.isInvalidated && Date.now() - previous.dataUpdatedAt < inlineIntervalMs
      const ids = followUp ? pending : running
      let samples: ContainerInlineStats[] = []
      try {
        samples = await commands.listContainersInlineStats(envId, ids)
      } catch (error) {
        if (!followUp) throw error
      } finally {
        if (!signal.aborted) recordContainers(client, envId, ids, samples)
      }
      if (!followUp || !previous?.data) return samples

      // Only the first frame gets a fast follow-up. Keep the rest of the batch even if it fails.
      const byId = new Map(samples.map((item) => [item.container_id, item]))
      return previous.data.map((item) =>
        item.awaiting_delta ? { ...(byId.get(item.container_id) ?? item), awaiting_delta: false } : item
      )
    },
    refetchInterval: ({ state }) =>
      nextInterval(
        state.data?.some((item) => item.awaiting_delta),
        state.dataUpdatedAt,
        inlineIntervalMs
      ),
  })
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
      if (state.status === 'error' || state.data === null) return unavailableHostIntervalMs
      return nextInterval(state.data?.awaiting_delta, state.dataUpdatedAt)
    },
  })
}
