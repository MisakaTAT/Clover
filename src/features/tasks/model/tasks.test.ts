import { afterEach, expect, it } from 'vitest'
import { beginTask, clearFinished, discardTasks, getTasks, trackTask } from '@/features/tasks/model/tasks'
import { batchState, batchToast } from '@/shared/lib/batch-state'
import { toast } from '@/shared/components/toast'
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

it.each([
  [0, 0, 0, 'completed', 'success'],
  [1, 0, 1, 'completed', 'success'],
  [0, 0, 2, 'skipped', 'neutral'],
  [0, 1, 2, 'failed', 'error'],
  [1, 1, 1, 'partial', 'warning'],
] as const)(
  'reports %i successes, %i failures and %i skipped items as %s',
  (success, failed, skipped, state, level) => {
    expect(batchState(success, failed, skipped)).toBe(state)
    expect(batchToast(success, failed, skipped)).toBe(toast[level])
  }
)
