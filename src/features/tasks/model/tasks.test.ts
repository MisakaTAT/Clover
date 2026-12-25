import { afterEach, expect, it } from 'vitest'
import { beginTask, clearFinished, discardTasks, getTasks, trackTask } from '@/features/tasks/model/tasks'
const report = { kind: 'report', title: 'ui.security.scan', name: 'demo:v1' } as const
afterEach(() => {
  discardTasks('a')
  discardTasks('b')
  clearFinished()
})
it('orders by completion across environments and drops stale updates after a target change', () => {
  const a = beginTask({ ...report, envId: 'a' })
  const b = beginTask({ ...report, envId: 'b' })
  const c = beginTask({ ...report, envId: 'a' })
  b.update({ state: 'completed' })
  a.update({ state: 'failed' })
  expect(getTasks().map((task) => task.id)).toEqual([c.id, a.id, b.id])
  clearFinished()
  expect(getTasks().map((task) => task.id)).toEqual([c.id])
  discardTasks('a')
  c.update({ state: 'completed' })
  expect(getTasks()).toHaveLength(0)
})
it('keeps active tasks outside the bounded history and preserves partial failures', async () => {
  const a = beginTask({ ...report, envId: 'a' })
  for (let i = 0; i < 22; i++) await trackTask('b', report, async () => i)
  await trackTask('b', { kind: 'cleanup', title: 'ui.tasks.cleanup', name: '' }, async (publish) =>
    publish({ state: 'partial' })
  )
  expect(getTasks()).toHaveLength(21)
  expect(getTasks()[0].id).toBe(a.id)
  expect(getTasks()[1].state).toBe('partial')
})
