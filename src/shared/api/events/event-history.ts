import type { DockerEvent } from '@/types/app-bindings'

export const MAX_EVENTS = 500

export function createEventHistory() {
  let snapshot: DockerEvent[] = []
  const listeners = new Set<() => void>()
  let paused = false
  let unseen = 0

  function publish(next: DockerEvent[]) {
    snapshot = next
    if (!paused) listeners.forEach((notify) => notify())
  }

  return {
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => listeners.delete(notify)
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
      if (paused) unseen += next.length - snapshot.length
      publish(next.slice(0, MAX_EVENTS))
    },
    clear() {
      unseen = 0
      publish([])
    },
    pause: () => {
      paused = true
    },
    resume: () => {
      paused = false
      unseen = 0
      listeners.forEach((notify) => notify())
    },
  }
}
