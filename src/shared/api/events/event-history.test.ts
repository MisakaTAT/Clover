import { expect, it, vi } from 'vitest'
import { createEventHistory, MAX_EVENTS } from '@/shared/api/events/event-history'
import type { DockerEvent } from '@/types/app-bindings'

const event = (id: number): DockerEvent => ({
  event_id: String(id),
  event_type: 'container',
  event_type_label: 'Container',
  action: 'start',
  action_tone: 'success',
  actor_id: String(id),
  actor_name: 'worker-' + id,
  actor_image: 'worker:latest',
  scope: 'local',
  time: '',
  detail: '',
  attributes: [],
})

it('buffers new events while paused, deduplicates batches and publishes once on resume', () => {
  const history = createEventHistory()
  const notify = vi.fn()
  history.subscribe(notify)
  history.prepend([event(1), event(2)])
  expect(history.getSnapshot().map((item) => item.event_id)).toEqual(['2', '1'])
  history.pause()
  notify.mockClear()
  history.prepend([event(2), event(3)])
  expect(history.getUnseenCount()).toBe(1)
  expect(history.getSnapshot().map((item) => item.event_id)).toEqual(['3', '2', '1'])
  expect(notify).not.toHaveBeenCalled()
  history.resume()
  expect(history.getUnseenCount()).toBe(0)
  expect(notify).toHaveBeenCalledOnce()
})

it('counts new events across history eviction and resets when cleared', () => {
  const history = createEventHistory()
  history.prepend([event(0)])
  history.pause()
  history.prepend(Array.from({ length: MAX_EVENTS + 1 }, (_, i) => event(i)))
  history.prepend([event(MAX_EVENTS), event(MAX_EVENTS + 1), event(MAX_EVENTS + 1)])
  expect(history.getUnseenCount()).toBe(MAX_EVENTS + 1)
  expect(history.getSnapshot()).toHaveLength(MAX_EVENTS)
  history.clear()
  expect(history.getUnseenCount()).toBe(0)
})

it('keeps only the newest bounded history', () => {
  const history = createEventHistory()
  history.prepend(Array.from({ length: MAX_EVENTS + 12 }, (_, index) => event(index)))
  expect(history.getSnapshot()).toHaveLength(MAX_EVENTS)
  expect(history.getSnapshot()[0].event_id).toBe(String(MAX_EVENTS + 11))
  expect(history.getSnapshot()[MAX_EVENTS - 1]?.event_id).toBe('12')
})
