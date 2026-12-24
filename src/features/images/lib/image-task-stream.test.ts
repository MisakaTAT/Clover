import { afterEach, expect, it, vi } from 'vitest'
import { Channel } from '@tauri-apps/api/core'
import { clearMocks } from '@tauri-apps/api/mocks'
import { mockCommands } from '@/types/app-bindings'
import { streamImageTask } from '@/features/images/lib/image-task-stream'

afterEach(clearMocks)

it('delivers completion on a dedicated channel before the start response', async () => {
  const ipc = mockCommands({
    startImageTask: ({ output }) => {
      output.onmessage({ type: 'done', payload: null })
      return 'mine'
    },
  })
  const operation = { image: 'app', kind: 'pull', platform: null } as const
  const onStreamId = vi.fn()
  await expect(streamImageTask('env', operation, { onProgress: vi.fn(), onStreamId })).resolves.toBeUndefined()
  expect(ipc.calls).toEqual([
    { command: 'startImageTask', args: { envId: 'env', operation, output: expect.any(Channel) } },
  ])
  expect(onStreamId).not.toHaveBeenCalled()
})

it('reports start failures without waiting for progress', async () => {
  mockCommands({ startImageTask: () => Promise.reject(new Error('unavailable')) })
  await expect(
    streamImageTask('env', { image: 'app', kind: 'pull', platform: null }, { onProgress: vi.fn(), onStreamId: vi.fn() })
  ).rejects.toThrow('unavailable')
})
