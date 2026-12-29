import { useState } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { dockerAccessOptions } from '@/features/engine/api/use-docker-access'
import { hostMetricsOptions } from '@/shared/api/metrics'
import { currentReading, staleTimestamp, useReadingTime, useRecentHost } from '@/shared/api/recent-metrics'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'

const overviewOptions = {
  retry: false,
  refetchInterval: 30_000,
  refetchOnWindowFocus: true,
} as const

// With no cached data a retry goes back to pending and temporarily clears query.error.
function useCardError({ isPending, error }: UseQueryResult) {
  const [lastError, setLastError] = useState(error)
  if (!isPending && error !== lastError) setLastError(error)
  return isPending ? lastError : error
}

export function useDashboard(envId: string, canMonitorHost: boolean) {
  const [refreshing, setRefreshing] = useState(false)
  // Share the workspace probe. The workspace owns recovery and its backoff after a failure.
  const engine = useQuery({
    ...dockerAccessOptions(envId),
    refetchOnMount: false,
    retryOnMount: false,
    refetchInterval: ({ state }) => (state.error ? false : overviewOptions.refetchInterval),
  })
  const summary = useQuery({
    ...overviewOptions,
    queryKey: qk.dashboard(envId),
    queryFn: () => commands.getDashboardSummary(envId),
  })
  const host = useQuery({ ...hostMetricsOptions(envId), enabled: canMonitorHost })
  const hostDisk = useQuery({
    ...overviewOptions,
    queryKey: qk.hostDiskUsage(envId),
    queryFn: () => commands.getHostDiskUsage(envId),
    enabled: canMonitorHost,
    staleTime: 30_000,
  })
  const dockerDisk = useQuery({
    ...overviewOptions,
    queryKey: qk.dockerDiskUsage(envId),
    queryFn: () => commands.getDockerDiskUsage(envId),
    refetchInterval: 60_000,
    staleTime: 60_000,
  })

  async function refresh() {
    const queries = [summary, engine, host, hostDisk, dockerDisk].filter((query) => query.isEnabled)
    setRefreshing(true)
    try {
      await Promise.all(queries.map((query) => query.refetch({ cancelRefetch: false })))
    } finally {
      setRefreshing(false)
    }
  }

  const metricsError = useCardError(host)
  const diskError = useCardError(hostDisk)
  const recent = useRecentHost(envId)
  // A successful disk sample is current for the full 30-second polling interval.
  const diskStaleAfter = recent?.disk?.failed ? undefined : overviewOptions.refetchInterval
  const clock = useReadingTime([
    recent?.host?.at,
    recent?.cpu?.at,
    recent?.load?.at,
    recent?.uptime?.at,
    { at: recent?.disk?.at, staleAfter: diskStaleAfter },
    ...Object.values(recent?.networks ?? {}).map((net) => net?.at),
  ])
  const { now } = clock
  const sample = currentReading(recent?.host, clock)
  const cpu = currentReading(recent?.cpu, clock)
  const disk = currentReading(recent?.disk, clock)
  const load = currentReading(recent?.load, clock)
  const uptime = currentReading(recent?.uptime, clock)
  return {
    data: summary.data,
    engine: engine.data,
    metrics:
      canMonitorHost && sample
        ? {
            ...sample.value,
            cpu_percent: cpu?.value ?? null,
            load_avg: load?.value,
            uptime_secs: uptime?.value,
          }
        : null,
    hostDisk: disk?.value,
    readingTimes: {
      host: staleTimestamp(sample?.at, now),
      cpu: staleTimestamp(cpu?.at, now),
      load: staleTimestamp(load?.at, now),
      uptime: staleTimestamp(uptime?.at, now),
      disk: staleTimestamp(disk?.at, now, diskStaleAfter),
      networks: recent?.networks,
      clock,
    },
    usage: dockerDisk.data,
    loadingSummary: summary.isPending,
    loadingHost: canMonitorHost && host.isPending && !sample,
    loadingUsage: dockerDisk.isPending,
    loadingEngine: engine.isPending,
    hostError: (sample ? null : metricsError) ?? (disk ? null : diskError),
    summaryError: useCardError(summary),
    usageError: useCardError(dockerDisk),
    engineError: useCardError(engine),
    refresh,
    refreshing,
  }
}
