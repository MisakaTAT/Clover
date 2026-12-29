import { skipToken, useQuery, type QueryClient, type QueryFilters } from '@tanstack/react-query'
import { useEffect, useReducer, useState } from 'react'
import { qk } from '@/shared/api/query-keys'
import type {
  Container,
  ContainerDetail,
  ContainerInlineStats,
  ContainerStatsPoint,
  HostMetrics,
  HostDiskUsage,
  NetworkSample,
} from '@/types/app-bindings'

export const readingLifetime = 60_000
export const readingRetention = 5 * 60_000
const staleAfter = 10_000

export interface Reading<T> {
  value: T
  at: number
  failed?: boolean
}

export interface ReadingClock {
  now: number
  activeSince: number
}

export type ReadingSchedule = number | { at: number | undefined; staleAfter?: number } | undefined

export function readingExpiresAt(at: number, activeSince = 0) {
  return Math.min(at + readingRetention, Math.max(at, activeSince) + readingLifetime)
}

export function recordReading<T>(
  previous: Reading<T> | undefined,
  value: T | null | undefined,
  now: number,
  waiting = false
): Reading<T> | undefined {
  if (value != null) return { value, at: now }
  if (!previous || now - previous.at >= readingRetention) return undefined
  if (waiting) return previous
  if (now - previous.at >= readingLifetime) return undefined
  return previous.failed ? undefined : { ...previous, failed: true }
}

export function currentReading<T>(reading: Reading<T> | undefined, clock: number | ReadingClock) {
  if (!reading) return undefined
  const now = typeof clock === 'number' ? clock : clock.now
  const activeSince = typeof clock === 'number' ? 0 : clock.activeSince
  return now < readingExpiresAt(reading.at, activeSince) ? reading : undefined
}

function isHidden() {
  return typeof document !== 'undefined' && document.hidden
}

// One timer per mounted panel. Fresh samples normally arrive before the first tick.
// Pause expiry timers while hidden and start a fresh active grace window on return.
export function useReadingTime(times: ReadingSchedule[]): ReadingClock {
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const [activeSince, setActiveSince] = useState(() => Date.now())
  const hidden = isHidden()

  useEffect(() => {
    if (typeof document === 'undefined') return
    const onVisibilityChange = () => {
      if (!document.hidden) setActiveSince(Date.now())
      refresh()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  const now = Date.now()
  let next = Infinity
  if (!hidden) {
    for (const entry of times) {
      const at = typeof entry === 'number' ? entry : entry?.at
      const threshold = typeof entry === 'object' && entry?.staleAfter != null ? entry.staleAfter : staleAfter
      if (at == null) continue
      const expiresAt = readingExpiresAt(at, activeSince)
      if (expiresAt <= now) continue
      const update = at + threshold > now ? at + threshold : now + 1000
      next = Math.min(next, update, expiresAt)
    }
  }
  useEffect(() => {
    if (hidden || !Number.isFinite(next)) return
    const timer = setTimeout(refresh, Math.max(0, next - Date.now()))
    return () => clearTimeout(timer)
  }, [hidden, next])
  return { now, activeSince }
}

export function staleTimestamp(at: number | undefined, now: number, threshold = staleAfter) {
  return at != null && now - at >= threshold ? at : undefined
}

interface ContainerReadings {
  inline?: Reading<ContainerInlineStats>
  resources?: Reading<ContainerStatsPoint | ContainerInlineStats>
  cpu?: Reading<number>
  network?: Reading<NetworkSample>
  startedAt?: string
}

interface HostReadings {
  host?: Reading<HostMetrics>
  disk?: Reading<HostDiskUsage>
  load?: Reading<NonNullable<HostMetrics['load_avg']>>
  uptime?: Reading<number>
  cpu?: Reading<number>
  networks: Record<string, Reading<NetworkSample> | undefined>
}

type ContainerReadingsById = Record<string, ContainerReadings>

export function useRecentContainers(envId: string) {
  return useQuery<ContainerReadingsById>({
    queryKey: qk.recentContainers(envId),
    queryFn: skipToken,
    gcTime: readingRetention,
  }).data
}

export function useRecentHost(envId: string) {
  return useQuery<HostReadings>({ queryKey: qk.recentHost(envId), queryFn: skipToken, gcTime: readingRetention }).data
}

// The list uses short IDs, while inspect and Docker events return full IDs.
export function metricId(id: string) {
  return id.slice(0, 12)
}

function networkReading(
  old: Reading<NetworkSample> | undefined,
  sample: NetworkSample | undefined,
  now: number,
  waiting?: boolean
) {
  const valid = sample?.rx_per_sec != null && sample.tx_per_sec != null
  return recordReading(old, valid ? sample : undefined, now, waiting)
}

function recordHost(client: QueryClient, envId: string, data?: HostMetrics | null) {
  const now = Date.now()
  client.setQueryData<HostReadings>(qk.recentHost(envId), (old) => {
    if (data?.uptime_secs != null && old?.uptime && data.uptime_secs < old.uptime.value) old = undefined
    const host = recordReading(old?.host, data, now)
    const networks: HostReadings['networks'] = {}
    for (const net of host?.value.interfaces ?? []) {
      const history = data && net.history
      networks[net.name] = networkReading(
        old?.networks[net.name],
        history?.[history.length - 1],
        now,
        data?.awaiting_delta
      )
    }
    return {
      host,
      networks,
      disk: old?.disk,
      load: recordReading(old?.load, data?.load_avg, now),
      uptime: recordReading(old?.uptime, data?.uptime_secs, now),
      cpu: recordReading(old?.cpu, data?.cpu_percent, now, data?.awaiting_delta),
    }
  })
}

function recordDisk(client: QueryClient, envId: string, data?: HostDiskUsage | null) {
  client.setQueryData<HostReadings>(qk.recentHost(envId), (old) => ({
    networks: {},
    ...old,
    disk: recordReading(old?.disk, data, Date.now()),
  }))
}

export function recordContainers(
  client: QueryClient,
  envId: string,
  ids: string[],
  samples: ContainerInlineStats[] | undefined
) {
  const now = Date.now()
  const byId = new Map(samples?.map((s) => [s.container_id, s]))
  client.setQueryData<ContainerReadingsById>(qk.recentContainers(envId), (old) => {
    const next = { ...old }
    for (const [id, row] of Object.entries(next)) {
      if (
        (!row.inline || now - row.inline.at >= readingRetention) &&
        (!row.resources || now - row.resources.at >= readingRetention)
      ) {
        delete next[id]
      }
    }
    for (const id of ids) {
      const key = metricId(id)
      const row = next[key]
      const sample = byId.get(id)
      next[key] = {
        ...row,
        inline: recordReading(row?.inline, sample, now),
        resources: recordReading(row?.resources, sample, now),
        cpu: recordReading(row?.cpu, sample?.cpu_percent, now, sample?.awaiting_delta),
      }
    }
    return next
  })
}

function recordDetail(client: QueryClient, envId: string, id: string, point?: ContainerStatsPoint) {
  const now = Date.now()
  const key = metricId(id)
  client.setQueryData<ContainerReadingsById>(qk.recentContainers(envId), (old) => {
    const row = old?.[key]
    return {
      ...old,
      [key]: {
        ...row,
        resources: recordReading(row?.resources, point, now),
        cpu: recordReading(row?.cpu, point?.cpu_percent, now, point?.awaiting_delta),
        network: networkReading(row?.network, point, now, point?.awaiting_delta),
      },
    }
  })
}

export function clearContainerReadings(client: QueryClient, envId: string, ids: string[]) {
  if (!ids.length) return
  const keys = new Set(ids.map(metricId))
  // A sample started before a restart must not populate the new process's readings.
  const queries: QueryFilters = {
    queryKey: qk.containers(envId),
    predicate: ({ queryKey }) => {
      const [, , , target, kind] = queryKey
      if (target === 'inline-stats' && Array.isArray(kind)) return kind.some((item) => keys.has(metricId(item)))
      return kind === 'stats-history' && typeof target === 'string' && keys.has(metricId(target))
    },
  }
  void client.cancelQueries(queries)
  void client.invalidateQueries({ ...queries, refetchType: 'none' })
  client.setQueryData<ContainerReadingsById>(qk.recentContainers(envId), (old) => {
    if (!old) return
    const next = { ...old }
    for (const key of keys) delete next[key]
    return next
  })
}

// Observe completed requests (including prefetches) once, independent of how many views read a query.
export function trackMetricReadings(client: QueryClient) {
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || (event.action.type !== 'success' && event.action.type !== 'error')) return
    const [scope, envId, resource, id, kind] = event.query.queryKey
    if (scope !== 'environment' || typeof envId !== 'string') return
    const data = event.action.type === 'success' ? event.action.data : undefined
    if (resource === 'host-metrics') recordHost(client, envId, data as HostMetrics | undefined)
    if (resource === 'host-disk-usage') recordDisk(client, envId, data as HostDiskUsage | undefined)
    if (resource !== 'containers') return
    if (kind === 'stats-history' && typeof id === 'string') {
      const points = data as ContainerStatsPoint[] | undefined
      recordDetail(client, envId, id, points?.[points.length - 1])
    }
    if (kind === 'detail' && data) {
      const detail = data as ContainerDetail
      if (!detail.id) return
      const key = metricId(detail.id)
      const previous = client.getQueryData<ContainerReadingsById>(qk.recentContainers(envId))?.[key]
      if (detail.state !== 'running' || (previous?.startedAt && previous.startedAt !== detail.started_at)) {
        clearContainerReadings(client, envId, [key])
      }
      if (detail.state !== 'running') return
      client.setQueryData<ContainerReadingsById>(qk.recentContainers(envId), (old) => {
        return { ...old, [key]: { ...old?.[key], startedAt: detail.started_at } }
      })
    }
    if (id === undefined && Array.isArray(data)) {
      const old = client.getQueryData<ContainerReadingsById>(qk.recentContainers(envId))
      // Status-only snapshots cannot identify stopped or deleted containers.
      if (!old || data.some((row) => !row.id)) return
      const running = new Set((data as Container[]).filter((c) => c.state === 'running').map((c) => metricId(c.id)))
      const stopped = Object.keys(old).filter((key) => !running.has(key))
      clearContainerReadings(client, envId, stopped)
    }
  })
}
