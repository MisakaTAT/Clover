import type { DockerEvent } from '@/types/app-bindings'

export const MAX_EVENTS = 500

export function createEventHistory() {
  let snapshot: DockerEvent[] = []
  const listeners = new Set<() => void>()
  let paused = false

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
    prepend(batch: DockerEvent[]) {
      const seen = new Set<string>()
      publish(
        batch
          .slice()
          .reverse()
          .concat(snapshot)
          .filter((event) => {
            if (seen.has(event.event_id)) return false
            seen.add(event.event_id)
            return true
          })
          .slice(0, MAX_EVENTS)
      )
    },
    clear: () => publish([]),
    pause: () => {
      paused = true
    },
    resume: () => {
      paused = false
      listeners.forEach((notify) => notify())
    },
  }
}
