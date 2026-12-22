import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { commands, type ImagePullDone } from '@/types/app-bindings'
import { pullImage } from '@/features/images/lib/pull-image-stream'

beforeEach(() => {
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('delivers completion on a dedicated channel before the start response', async () => {
  const result: ImagePullDone = { success: true, error: null, final_status: null }
  vi.spyOn(commands, 'startImagePull').mockImplementation(async (_env, _image, output) => {
    output.onmessage({ type: 'done', payload: result })
    return 'mine'
  })
  const onStreamId = vi.fn()
  await expect(pullImage('env', 'app', { onProgress: vi.fn() }, { onStreamId })).resolves.toEqual(result)
  expect(onStreamId).toHaveBeenCalledWith('mine')
})

it('reports start failures without waiting for progress', async () => {
  vi.spyOn(commands, 'startImagePull').mockRejectedValue(new Error('unavailable'))
  await expect(pullImage('env', 'app', { onProgress: vi.fn() })).rejects.toThrow('unavailable')
})
