import { QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { clearMocks } from '@tauri-apps/api/mocks'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { mockCommands } from '@/types/app-bindings'
import { imagePruneOptions, usePruneImages } from '@/features/images/api/use-images'

vi.mock('@/shared/components/toast', () => ({ toast: { success: vi.fn() } }))

it('routes each prune operation to the active environment and invalidates its images only', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.createElement('div'))
  const client = createQueryClient()
  const result = () => ({ deleted_count: 2, reclaimed: '1 MiB' })
  const ipc = mockCommands({ pruneDanglingImages: result, pruneUnusedImages: result, pruneBuilderCache: result })
  let run!: ReturnType<typeof usePruneImages>['mutateAsync']
  function Probe() {
    run = usePruneImages('dev').mutateAsync
    return null
  }
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      )
    )
    client.setQueryData(qk.images('prod'), [])
    for (const option of imagePruneOptions) {
      client.setQueryData(qk.images('dev'), [])
      await act(async () => {
        await run(option)
      })
      expect(client.getQueryState(qk.images('dev'))?.isInvalidated).toBe(true)
      expect(client.getQueryState(qk.images('prod'))?.isInvalidated).toBe(false)
    }
    expect(ipc.calls).toEqual([
      { command: 'pruneDanglingImages', args: { envId: 'dev' } },
      { command: 'pruneUnusedImages', args: { envId: 'dev' } },
      { command: 'pruneBuilderCache', args: { envId: 'dev' } },
    ])
  } finally {
    await act(async () => root.unmount())
    client.clear()
    clearMocks()
    vi.unstubAllGlobals()
  }
})
