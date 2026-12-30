import i18n from '@/app/i18n'
import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import {
  events,
  commands,
  type DockerEvent,
  type DockerResource,
  type DockerStreamEvent,
  type EventSubscription,
  type EventStreamStatus,
} from '@/types/app-bindings'
import { toastAppError } from '@/shared/lib/errors'
import { createEventHistory, MAX_EVENTS } from '@/shared/api/events/event-history'

const ERROR_TOAST_THRESHOLD = 3
const ERROR_TOAST_COOLDOWN_MS = 10_000
/** `docker compose up` 之类操作会瞬间刷出大量事件 */
const EVENT_FLUSH_INTERVAL_MS = 100

interface UseEngineEventsOptions {
  envId: string
  enabled?: boolean
  onRefresh?: (resources: DockerResource[]) => void
  onReconnect?: () => void
  onEvent?: (event: DockerEvent) => void
}

export function useEngineEvents({ envId, enabled = true, onRefresh, onReconnect, onEvent }: UseEngineEventsOptions) {
  const history = useMemo(createEventHistory, [envId])
  const [status, setStatus] = useState<EventStreamStatus>('connecting')
  const onRefreshRef = useRef(onRefresh)
  const onReconnectRef = useRef(onReconnect)
  const onEventRef = useRef(onEvent)
  const pendingEventsRef = useRef<DockerEvent[]>([])
  const pendingEventIdsRef = useRef(new Set<string>())
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  onRefreshRef.current = onRefresh
  onReconnectRef.current = onReconnect
  onEventRef.current = onEvent

  const flushEvents = useCallback(() => {
    if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current)
    flushTimerRef.current = null
    const pending = pendingEventsRef.current
    if (pending.length === 0) return
    pendingEventsRef.current = []
    pendingEventIdsRef.current.clear()
    history.prepend(pending)
  }, [history])

  useEffect(() => {
    setStatus(enabled ? 'connecting' : 'disconnected')
    if (!enabled) return

    let disposed = false
    let subscription: EventSubscription | undefined
    let connected = false
    let errorStreak = 0
    let lastToast: { key: string; at: number } | undefined
    let unlisten: (() => void) | undefined
    const pending: DockerStreamEvent[] = []

    function stop(current: EventSubscription) {
      void commands
        .stopEventStream(envId, current.subscription_id)
        .catch((error) => console.error('Failed to stop Docker event stream', { envId, error }))
    }

    function dispose() {
      if (disposed) return
      disposed = true
      pending.length = 0
      flushEvents()
      unlisten?.()
      if (subscription) stop(subscription)
    }

    function receive(event: DockerStreamEvent) {
      if (disposed) return
      // The shared stream can emit before the start command returns its ID.
      if (!subscription) {
        pending.push(event)
        return
      }
      if (event.stream_id !== subscription.stream_id) return
      const { frame } = event
      switch (frame.type) {
        case 'data': {
          const { payload } = frame
          if (pendingEventIdsRef.current.has(payload.event_id)) return
          onEventRef.current?.(payload)
          pendingEventIdsRef.current.add(payload.event_id)
          pendingEventsRef.current.push(payload)
          if (pendingEventsRef.current.length >= MAX_EVENTS) {
            flushEvents()
          } else if (flushTimerRef.current === null) {
            flushTimerRef.current = setTimeout(flushEvents, EVENT_FLUSH_INTERVAL_MS)
          }
          return
        }
        case 'status':
          if (frame.payload === 'connected') {
            if (connected) onReconnectRef.current?.()
            connected = true
            errorStreak = 0
            lastToast = undefined
          }
          setStatus(frame.payload)
          return
        case 'refresh':
          onRefreshRef.current?.(frame.payload)
          return
        case 'error': {
          if (++errorStreak < ERROR_TOAST_THRESHOLD) return
          const { code, detail } = frame.payload
          const key = code + ':' + (detail ?? '')
          const now = Date.now()
          if (lastToast?.key === key && now - lastToast.at < ERROR_TOAST_COOLDOWN_MS) return
          lastToast = { key, at: now }
          toastAppError(frame.payload, i18n.t('ui.events.streamFailed'))
          return
        }
      }
    }

    async function start() {
      const off = await events.dockerStreamEvent.listen(({ payload }) => receive(payload))
      if (disposed) return off()
      unlisten = off
      const current = await commands.startEventStream(envId)
      if (disposed) return stop(current)
      subscription = current
      for (const event of pending) receive(event)
      pending.length = 0
    }

    void start().catch((error) => {
      console.error('Failed to start Docker event stream', { envId, error })
      if (!disposed) setStatus('disconnected')
      dispose()
    })
    return dispose
  }, [envId, enabled, flushEvents])

  const clearEvents = useCallback(() => {
    pendingEventsRef.current = []
    pendingEventIdsRef.current.clear()
    history.clear()
  }, [history])

  return { history, status, clearEvents }
}
