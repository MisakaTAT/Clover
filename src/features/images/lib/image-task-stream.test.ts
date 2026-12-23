import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commands } from '@/types/app-bindings'
import { streamImageTask } from '@/features/images/lib/image-task-stream'

beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('delivers completion on a dedicated channel before the start response', async () => {
  vi.spyOn(commands, 'startImageTask').mockImplementation(async (_env, _op, output) => {
    output.onmessage({ type: 'done', payload: null })
    return 'mine'
  })
  const onStreamId = vi.fn()
  await expect(
    streamImageTask('env', { image: 'app', kind: 'pull', platform: null }, { onProgress: vi.fn(), onStreamId })
  ).resolves.toBeUndefined()
  expect(onStreamId).not.toHaveBeenCalled()
})

it('reports start failures without waiting for progress', async () => {
  vi.spyOn(commands, 'startImageTask').mockRejectedValue(new Error('unavailable'))
  await expect(
    streamImageTask('env', { image: 'app', kind: 'pull', platform: null }, { onProgress: vi.fn(), onStreamId: vi.fn() })
  ).rejects.toThrow('unavailable')
})
