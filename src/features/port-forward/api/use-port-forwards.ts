import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { events, commands, type ForwardSpeed, type ForwardAction } from '@/types/app-bindings'
import i18n from '@/app/i18n'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function usePortForwards(enabled = true) {
  return useQuery({
    queryKey: qk.portForwards(),
    queryFn: () => commands.listPortForwardsAll(),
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

export function useForwardTraffic() {
  const [speeds, setSpeeds] = useState(new Map<string, ForwardSpeed>())
  useEffect(() => {
    let closed = false
    const subscription = events.forwardTraffic
      .listen(({ payload }) => {
        if (!closed && !document.hidden) setSpeeds(new Map(payload.samples.map((sample) => [sample.id, sample])))
      })
      .catch((error) => console.error('Forward traffic subscription failed', error))
    const clear = () => setSpeeds(new Map())
    document.addEventListener('visibilitychange', clear)
    return () => {
      closed = true
      document.removeEventListener('visibilitychange', clear)
      void subscription.then((unlisten) => unlisten?.())
    }
  }, [])
  return speeds
}
