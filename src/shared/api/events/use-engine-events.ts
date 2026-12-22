import i18n from '@/app/i18n'
import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import {
  events,
  commands,
  type DockerEvent,
  type DockerStreamError,
  type DockerStreamPayload,
  type DockerStreamRefresh,
  type DockerStreamStatus,
  type EventSubscription,
  type EventStreamStatus,
} from '@/types/app-bindings'
import { toastAppError } from '@/shared/lib/errors'

const MAX_EVENTS = 500
const ERROR_TOAST_THRESHOLD = 3
const ERROR_TOAST_COOLDOWN_MS = 10_000
/** `docker compose up` 之类操作会瞬间刷出大量事件 */
const EVENT_FLUSH_INTERVAL_MS = 100

interface UseEngineEventsOptions {
  envId: string
  enabled?: boolean
  onRefresh?: (resources: DockerStreamRefresh['resources']) => void
}

// Keep a bounded history even when no Events page is mounted. Only readers subscribe.
function createEventHistory() {
  let snapshot: DockerEvent[] = []
  const listeners = new Set<() => void>()
  function publish(next: DockerEvent[]) {
    snapshot = next
    listeners.forEach((notify) => notify())
  }
  return {
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    getSnapshot: () => snapshot,
    prepend(batch: DockerEvent[]) {
      publish(batch.reverse().concat(snapshot).slice(0, MAX_EVENTS))
    },
    clear: () => publish([]),
  }
}

export function useEngineEvents({ envId, enabled = true, onRefresh }: UseEngineEventsOptions) {
  const history = useMemo(createEventHistory, [envId, enabled])
  const [status, setStatus] = useState<EventStreamStatus>('connecting')
  const onRefreshRef = useRef(onRefresh)
  const pendingEventsRef = useRef<DockerEvent[]>([])
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  onRefreshRef.current = onRefresh

  const flushEvents = useCallback(() => {
    flushTimerRef.current = null
    const pending = pendingEventsRef.current
    if (pending.length === 0) return
    pendingEventsRef.current = []
    history.prepend(pending)
  }, [history])

  const clearPendingEvents = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
    }
    pendingEventsRef.current = []
  }, [])

  useEffect(() => {
    setStatus(enabled ? 'connecting' : 'disconnected')
    if (!enabled) return

    let disposed = false
    let subscription: EventSubscription | undefined
    let errorStreak = 0
    let lastToast: { key: string; at: number } | undefined
    const unlisten: Array<() => void> = []
    const pending: Array<(streamId: string) => void> = []

    function dispose() {
      disposed = true
      pending.length = 0
      clearPendingEvents()
      for (const off of unlisten.splice(0)) off()
      if (subscription) {
        void commands.stopEventStream(envId, subscription.subscription_id).catch(() => {})
        subscription = undefined
      }
    }

    // Listeners can resolve after cleanup, including when a sibling fails to register.
    async function register(listener: Promise<() => void>) {
      const off = await listener
      if (disposed) off()
      else unlisten.push(off)
    }

    function receive<T extends { stream_id: string }>(apply: (payload: T) => void) {
      return ({ payload }: { payload: T }) => {
        if (disposed) return
        if (subscription) {
          if (payload.stream_id === subscription.stream_id) apply(payload)
        } else {
          pending.push((id) => {
            if (payload.stream_id === id) apply(payload)
          })
        }
      }
    }

    async function start() {
      const applyPayload = (p: DockerStreamPayload) => {
        pendingEventsRef.current.push(p.event)
        if (pendingEventsRef.current.length > MAX_EVENTS) pendingEventsRef.current.shift()
        if (flushTimerRef.current === null) {
          flushTimerRef.current = setTimeout(flushEvents, EVENT_FLUSH_INTERVAL_MS)
        }
      }
      const applyStatus = (p: DockerStreamStatus) => {
        if (p.status === 'connected') {
          errorStreak = 0
          lastToast = undefined
        }
        setStatus(p.status)
      }
      const applyError = (p: DockerStreamError) => {
        if (++errorStreak < ERROR_TOAST_THRESHOLD) return
        const key = p.error.code + ':' + (p.error.detail ?? '')
        const now = Date.now()
        if (lastToast?.key === key && now - lastToast.at < ERROR_TOAST_COOLDOWN_MS) return
        lastToast = { key, at: now }
        toastAppError(p.error, i18n.t('ui.events.streamFailed'))
      }
      const applyRefresh = (p: DockerStreamRefresh) => onRefreshRef.current?.(p.resources)

      await Promise.all([
        register(events.dockerStreamPayload.listen(receive(applyPayload))),
        register(events.dockerStreamStatus.listen(receive(applyStatus))),
        register(events.dockerStreamRefresh.listen(receive(applyRefresh))),
        register(events.dockerStreamError.listen(receive(applyError))),
      ])
      if (disposed) return
      subscription = await commands.startEventStream(envId)
      if (disposed) return dispose()
      for (const apply of pending.splice(0)) apply(subscription.stream_id)
    }

    void start().catch(() => {
      if (!disposed) setStatus('disconnected')
      dispose()
    })
    return dispose
  }, [envId, enabled, clearPendingEvents, flushEvents])

  const clearEvents = useCallback(() => {
    clearPendingEvents()
    history.clear()
  }, [clearPendingEvents, history])

  return { history, status, clearEvents }
}
