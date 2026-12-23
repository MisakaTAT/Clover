import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { hostMetricsOptions } from '@/shared/api/metrics'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'

const overviewOptions = {
  retry: false,
  refetchInterval: 30_000,
  refetchOnWindowFocus: true,
} as const

export function useDashboard(envId: string, canMonitorHost: boolean) {
  const [refreshing, setRefreshing] = useState(false)
  const summary = useQuery({
    ...overviewOptions,
    queryKey: qk.dashboard(envId),
    queryFn: () => commands.getDashboardSummary(envId),
    staleTime: 0,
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

  const queries = [summary, host, hostDisk, dockerDisk].filter((query) => query.isEnabled)
  async function refresh() {
    setRefreshing(true)
    try {
      await Promise.all(queries.map((query) => query.refetch({ cancelRefetch: false })))
    } finally {
      setRefreshing(false)
    }
  }

  return {
    data: summary.data,
    metrics: canMonitorHost ? host.data : null,
    hostDisk: hostDisk.data,
    usage: dockerDisk.data,
    loadingSummary: summary.isPending,
    loadingHost: canMonitorHost && host.isPending,
    awaitingDelta: !host.isError && !!host.data?.awaiting_delta,
    loadingHostDisk: canMonitorHost && hostDisk.isPending,
    loadingUsage: dockerDisk.isPending,
    error: queries.find((query) => query.error)?.error,
    refresh,
    refreshing,
  }
}
