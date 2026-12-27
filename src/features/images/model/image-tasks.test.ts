import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { commands, type AppError, type ImageTaskFrame } from '@/types/app-bindings'
import i18n from '@/app/i18n'
import { imagePresentation } from '@/features/tasks/model/task-presentation'
import { clearFinished, discardTasks, getTasks } from '@/features/tasks/model/tasks'
import { imageTasks, startImageTask } from '@/features/images/model/image-tasks'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'

const client = new QueryClient()
const pull = { kind: 'pull', image: 'nginx', platform: null } as const
const cancelled: AppError = {
  code: 'image.task_cancelled',
  kind: 'conflict',
  params: {},
  detail: null,
  retryable: false,
}
const channels: ((frame: ImageTaskFrame) => void)[] = []

beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.spyOn(toast, 'success').mockReturnValue(1)
  vi.spyOn(toast, 'neutral').mockReturnValue(1)
  vi.spyOn(toast, 'warning').mockReturnValue(1)
  vi.spyOn(toast, 'error').mockReturnValue(1)
  vi.spyOn(commands, 'startImageTask').mockImplementation(async (_env, _op, channel) => {
    channels.push((frame) => channel.onmessage(frame))
    return 'stream-' + channels.length
  })
})
afterEach(() => {
  channels.length = 0
  discardTasks('a')
  discardTasks('b')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('deduplicates canonical tags, keeping other images and environments independent', async () => {
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const id = startImageTask(client, 'a', pull)
  expect(startImageTask(client, 'a', { ...pull, image: 'docker.io/library/nginx:latest' })).toBe(id)
  startImageTask(client, 'b', pull)
  startImageTask(client, 'a', { kind: 'push', image: 'demo:v1' })
  expect(channels).toHaveLength(3)
  const all = getTasks()
  const snapshot = imageTasks('a')
  channels[2]({ type: 'output', payload: 'Pushed' })
  expect(getTasks()).toBe(all)
  expect(snapshot[0].progress.read().log).toBe('Pushed')
  expect(snapshot[1].progress.read().log).toBeUndefined()
  channels[2]({ type: 'done', payload: null })
  await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.images('a') }))
  clearFinished()
  expect(imageTasks('a').map((t) => t.id)).toEqual([id])
  expect(imageTasks('b')[0].state).toBe('running')
  channels[0]({ type: 'done', payload: null })
  channels[1]({ type: 'done', payload: null })
  await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3))
})

it.each([true, false])(
  'keeps partial check results and refreshes only update badges (legacy error frame=%s)',
  async (legacy) => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const check = { kind: 'check' as const, images: ['demo:v1', 'other:v1'] }
    const id = startImageTask(client, 'a', check)
    expect(startImageTask(client, 'a', check)).toBe(id)
    expect(imageTasks('b')).toHaveLength(0)
    channels[0]({ type: 'checking', payload: 1 })
    expect(imageTasks('a')[0].progress.read().checked).toBe(1)
    const row = {
      image: 'demo:v1',
      status: 'update_available' as const,
      local_digest: 'a',
      remote_digest: 'b',
      checked_at: '',
      error: null,
      error_detail: null,
    }
    channels[0]({
      type: 'checked',
      payload: [
        row,
        {
          ...row,
          image: 'other:v1',
          status: 'error',
          error: 'registry.request_failed',
          error_detail: 'quota exceeded',
        },
      ],
    })
    channels[0]({
      type: 'done',
      payload: legacy ? { ...cancelled, code: 'registry.request_failed', detail: 'quota exceeded' } : null,
    })
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.imageUpdates('a') }))
    expect(imageTasks('a')[0].state).toBe('partial')
    const task = imageTasks('a')[0]
    expect(task.progress.read().results?.[0]).toEqual(row)
    expect(imagePresentation(task, task.progress.read(), 'Local')).toMatchObject({
      environment: 'Local',
      summary: i18n.t('ui.tasks.updates_one', { count: 1 }),
      failure: i18n.t('ui.tasks.failures', { total: 1 }),
    })
    expect(toast.warning).toHaveBeenCalledWith(i18n.t('ui.tasks.checkPartial'), { description: 'quota exceeded' })
    expect(toast.error).not.toHaveBeenCalled()
    clearFinished()
    expect(imageTasks('a')).toHaveLength(0)
  }
)

it('counts unavailable digests and invalidated rows as skipped', async () => {
  startImageTask(client, 'a', { kind: 'check', images: ['demo:v1', 'local:v1'] })
  channels[0]({ type: 'checked', payload: [{ image: 'local:v1', status: 'unknown', checked_at: '' }] })
  channels[0]({ type: 'done', payload: null })
  await vi.waitFor(() => expect(imageTasks('a')[0].state).toBe('skipped'))
  expect(toast.neutral).toHaveBeenCalledOnce()
  expect(toast.success).not.toHaveBeenCalled()
  const task = imageTasks('a')[0]
  expect(imagePresentation(task, task.progress.read(), 'Local')).toMatchObject({
    summary: i18n.t('ui.tasks.skipped', { total: 2 }),
    status: undefined,
  })
})

it('queues one early cancellation and waits for its terminal frame', async () => {
  const cancel = vi.spyOn(commands, 'cancelImageTask').mockResolvedValue(null)
  startImageTask(client, 'a', pull)
  const task = imageTasks('a')[0]
  task.cancel()
  task.cancel()
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith('stream-1'))
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(imageTasks('a')[0].state).toBe('cancelling')
  channels[0]({ type: 'done', payload: cancelled })
  channels[0]({ type: 'output', payload: 'late' })
  await vi.waitFor(() => expect(imageTasks('a')[0].state).toBe('cancelled'))
  expect(task.progress.read().log).toBeUndefined()
  expect(toast.error).not.toHaveBeenCalled()
})

it('restores the running task when cancellation fails and allows retry after failure', async () => {
  vi.spyOn(commands, 'cancelImageTask').mockRejectedValue(new Error('offline'))
  const id = startImageTask(client, 'a', { kind: 'import', path: 'app.tar' })
  const first = imageTasks('a')[0]
  first.cancel()
  await vi.waitFor(() => expect(imageTasks('a')[0].state).toBe('running'))
  channels[0]({ type: 'transfer', payload: { transferred: '5 B', total: '10 B', percent: 50 } })
  channels[0]({ type: 'output', payload: 'Loading' })
  channels[0]({ type: 'done', payload: { ...cancelled, code: 'image.import_failed' } })
  await vi.waitFor(() => expect(imageTasks('a')[0].state).toBe('failed'))
  expect(first.progress.read().transfer?.percent).toBe(50)
  expect(startImageTask(client, 'a', first.request)).not.toBe(id)
  channels[1]({ type: 'done', payload: null })
  await vi.waitFor(() => expect(imageTasks('a')[0].state).toBe('completed'))
})

it('discards late frames when an environment target changes, even before the stream ID arrives', async () => {
  const cancel = vi.spyOn(commands, 'cancelImageTask').mockResolvedValue(null)
  startImageTask(client, 'a', pull)
  discardTasks('a')
  const id = startImageTask(client, 'a', pull)
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith('stream-1'))
  channels[0]({ type: 'done', payload: null })
  channels[1]({ type: 'done', payload: null })
  await vi.waitFor(() => expect(imageTasks('a')[0].state).toBe('completed'))
  expect(imageTasks('a').map((task) => task.id)).toEqual([id])
  expect(toast.success).toHaveBeenCalledTimes(1)
})

it('does not count missing digests as successful checks', async () => {
  startImageTask(client, 'a', { kind: 'check', images: ['api', 'redis'] })
  const row = { local_digest: null, remote_digest: null, checked_at: '', error_detail: null }
  channels[0]({
    type: 'checked',
    payload: [
      { ...row, image: 'api', status: 'unknown', error: null },
      { ...row, image: 'redis', status: 'error', error: 'registry.request_failed', error_detail: 'quota exceeded' },
    ],
  })
  channels[0]({ type: 'done', payload: { ...cancelled, code: 'registry.request_failed', detail: 'quota exceeded' } })
  await vi.waitFor(() => expect(imageTasks('a')[0].state).toBe('failed'))
  expect(toast.error).toHaveBeenCalledOnce()
  expect(toast.warning).not.toHaveBeenCalled()
})

it('keeps plain exports inline, then reveals the final archive', async () => {
  startImageTask(client, 'a', { kind: 'export', image: 'web:v1', directory: '/tmp', file_name: 'web', image_id: 'abc' })
  const view = () => {
    const task = imageTasks('a')[0]
    return imagePresentation(task, task.progress.read(), 'Local')
  }
  channels[0]({ type: 'transfer', payload: { transferred: '12 B', total: '24 B', percent: 50 } })
  expect(view()).toMatchObject({ detail: false, destination: undefined, percent: 50 })
  channels[0]({ type: 'done', payload: null })
  await vi.waitFor(() => expect(view()).toMatchObject({ detail: false, destination: '/tmp/web.tar' }))
})
