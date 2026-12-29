import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { inlineStatsOptions } from '@/shared/api/metrics'
import {
  currentReading,
  metricId,
  staleTimestamp,
  useReadingTime,
  useRecentContainers,
} from '@/shared/api/recent-metrics'
import type { Container, ContainerInlineStats } from '@/types/app-bindings'

export interface InlineReading {
  sample?: ContainerInlineStats
  cpu_percent: number | null
  staleAt?: number
  cpuStaleAt?: number
}

export function useInlineStats(envId: string, rows: Container[], visibleIds: string[], enabled: boolean) {
  const running = useMemo(() => (enabled ? rows.filter((row) => row.state === 'running') : []), [enabled, rows])
  const targets = useMemo(() => {
    const visible = new Set(visibleIds)
    return running
      .filter((c) => visible.has(c.id))
      .map((c) => c.id)
      .sort()
  }, [visibleIds, running])

  useQuery(inlineStatsOptions(envId, targets))
  const readings = useRecentContainers(envId)
  // The first render precedes IntersectionObserver. Show cached rows immediately, but only poll and age visible ones.
  const times = useMemo(
    () =>
      targets.flatMap((id) => {
        const row = readings?.[metricId(id)]
        return [row?.inline?.at, row?.cpu?.at]
      }),
    [targets, readings]
  )
  const { now, activeSince } = useReadingTime(times)
  return useMemo(() => {
    if (!readings || !running.length) return undefined
    const clock = { now, activeSince }
    const result = new Map<string, InlineReading>()
    for (const c of running) {
      const row = readings[metricId(c.id)]
      const sample = currentReading(row?.inline, clock)
      const cpu = currentReading(row?.cpu, clock)
      if (!sample && !cpu) continue
      result.set(c.id, {
        sample: sample?.value,
        cpu_percent: cpu?.value ?? null,
        cpuStaleAt: staleTimestamp(cpu?.at, now),
        staleAt: staleTimestamp(sample?.at, now),
      })
    }
    return result
  }, [readings, running, now, activeSince])
}
