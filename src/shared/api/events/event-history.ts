import type { DockerEvent } from '@/types/app-bindings'

export const MAX_EVENTS = 500

export function createEventHistory() {
  let snapshot: DockerEvent[] = []
  const listeners = new Set<() => void>()
  const unseenListeners = new Set<() => void>()
  let paused = false
  let unseen = 0

  function publish(next: DockerEvent[]) {
    snapshot = next
    if (!paused) listeners.forEach((notify) => notify())
  }

  function publishUnseen(next: number) {
    if (next === unseen) return
    unseen = next
    unseenListeners.forEach((notify) => notify())
  }

  return {
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    subscribeUnseen(notify: () => void) {
      unseenListeners.add(notify)
      return () => unseenListeners.delete(notify)
    },
    getSnapshot: () => snapshot,
    getUnseenCount: () => unseen,
    prepend(batch: DockerEvent[]) {
      const seen = new Set<string>()
      const next = batch
        .slice()
        .reverse()
        .concat(snapshot)
        .filter(({ event_id }) => {
          if (seen.has(event_id)) return false
          seen.add(event_id)
          return true
        })
      // Count additions before the rolling history drops older entries.
      if (paused) publishUnseen(unseen + next.length - snapshot.length)
      publish(next.slice(0, MAX_EVENTS))
    },
    clear() {
      publishUnseen(0)
      publish([])
    },
    pause: () => {
      paused = true
    },
    resume: () => {
      paused = false
      publishUnseen(0)
      listeners.forEach((notify) => notify())
    },
  }
}
