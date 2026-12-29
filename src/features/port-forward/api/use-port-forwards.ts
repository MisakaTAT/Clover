import { useEffect } from 'react'
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { events, commands, type ForwardSpeed, type PortForward, type ForwardAction } from '@/types/app-bindings'
import i18n from '@/app/i18n'
import {
  currentReading,
  readingExpiresAt,
  readingRetention,
  recordReading,
  staleTimestamp,
  useReadingTime,
  type Reading,
} from '@/shared/api/recent-metrics'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function usePortForwards(enabled = true) {
  return useQuery({
    queryKey: qk.portForwards(),
    queryFn: async ({ client, signal }) => {
      const rules = await commands.listPortForwardsAll()
      if (!signal.aborted) {
        const active = new Set(rules.filter((rule) => rule.bound_port).map((rule) => rule.id))
        client.setQueryData<TrafficSnapshot>(qk.recentForwardTraffic(), (old) =>
          old?.filter((item) => active.has(item.value.id))
        )
      }
      return rules
    },
    enabled,
    refetchOnMount: true,
    retry: false,
  })
}

function localizeAddressName(name: string) {
  return name === 'port_forward.all_interfaces' ? i18n.t('backend.port_forward.all_interfaces') : name
}

export function useLocalAddresses() {
  return useQuery({
    queryKey: qk.localAddresses(),
    queryFn: async () =>
      (await commands.listLocalAddresses()).map((address) => ({
        ...address,
        name: localizeAddressName(address.name),
      })),
    placeholderData: [
      { ip: '0.0.0.0', name: i18n.t('backend.port_forward.all_interfaces') },
      { ip: '127.0.0.1', name: '127.0.0.1 (localhost)' },
    ],
    staleTime: 30_000,
  })
}

export function useForwardTargets(env: string, container: string) {
  return useQuery({
    queryKey: qk.forwardTargets(env, container),
    queryFn: () => commands.forwardTargets(env, container),
    enabled: !!env && !!container,
    staleTime: 0,
    retry: false,
  })
}

export function useSaveForward() {
  return useInvalidatingMutation({
    mutationFn: (args: Parameters<typeof commands.savePortForward>) => commands.savePortForward(...args),
    invalidate: [qk.portForwards(), qk.activity()],
  })
}

export function useForwardAction() {
  return useInvalidatingMutation({
    mutationFn: ({ ids, action }: { ids: string[]; action: ForwardAction }) =>
      commands.applyPortForwardAction(ids, action),
    invalidate: [qk.portForwards(), qk.activity()],
  })
}

// Subscribe once for the layout. Refetch after registration so that a change
// between the initial read and listener registration cannot be lost.
export function useForwardEvents() {
  const client = useQueryClient()
  useEffect(() => {
    let closed = false
    let timer: ReturnType<typeof setTimeout>
    let fallback: ReturnType<typeof setInterval> | undefined
    const filters = { queryKey: qk.portForwards() }
    const refresh = () => {
      if (closed || document.hidden) return
      clearTimeout(timer)
      timer = setTimeout(async () => {
        await client.cancelQueries(filters)
        if (!closed) void client.invalidateQueries(filters)
      }, 40)
    }
    let unlisten: (() => void) | undefined
    void events.portForwardsChanged.listen(refresh).then(
      (off) => {
        if (closed) return off()
        unlisten = off
        refresh()
      },
      (error) => {
        if (closed) return
        console.error('Port forward change subscription failed; polling every 5 seconds instead', error)
        fallback = setInterval(refresh, 5000)
        refresh()
      }
    )
    document.addEventListener('visibilitychange', refresh)
    return () => {
      closed = true
      clearTimeout(timer)
      clearInterval(fallback)
      document.removeEventListener('visibilitychange', refresh)
      unlisten?.()
    }
  }, [client])
}

type TrafficSnapshot = Reading<ForwardSpeed>[]
export interface ForwardReading extends ForwardSpeed {
  at: number
  staleAt?: number
}

export function useForwardTraffic(rules: PortForward[] = [], updatedAt = 0) {
  const client = useQueryClient()
  const { data = [] } = useQuery<TrafficSnapshot>({
    queryKey: qk.recentForwardTraffic(),
    queryFn: skipToken,
    gcTime: readingRetention,
  })
  useEffect(() => {
    let closed = false
    const subscription = events.forwardTraffic
      .listen(({ payload }) => {
        if (closed || document.hidden) return
        const now = Date.now()
        // Each push contains all active listeners. A missing ID means the listener stopped.
        client.setQueryData<TrafficSnapshot>(qk.recentForwardTraffic(), (old) => {
          const previous = new Map(old?.map((item) => [item.value.id, item]))
          const next: TrafficSnapshot = []
          for (const sample of payload.samples) {
            const valid = sample.tx != null && sample.rx != null
            const reading = recordReading(previous.get(sample.id), valid ? sample : null, now)
            if (reading) next.push(reading)
          }
          return next
        })
      })
      .catch((error) => console.error('Forward traffic subscription failed', error))
    return () => {
      closed = true
      void subscription.then((unlisten) => unlisten?.())
    }
  }, [client])
  const clock = useReadingTime([updatedAt, ...data.map((item) => item.at)])
  const speeds = new Map<string, ForwardReading>()
  for (const item of data) {
    if (!currentReading(item, clock)) continue
    speeds.set(item.value.id, { ...item.value, at: item.at, staleAt: staleTimestamp(item.at, clock.now) })
  }
  // A newly fetched rule includes live counters even before the first speed event.
  if (updatedAt > 0 && clock.now < readingExpiresAt(updatedAt, clock.activeSince)) {
    for (const rule of rules) {
      if (!rule.bound_port || speeds.has(rule.id)) continue
      speeds.set(rule.id, { ...rule, tx: null, rx: null, at: updatedAt, staleAt: staleTimestamp(updatedAt, clock.now) })
    }
  }
  return speeds
}
