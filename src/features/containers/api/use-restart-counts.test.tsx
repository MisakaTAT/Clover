import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { createQueryClient } from '@/shared/api/query-client'
import { commands } from '@/types/app-bindings'
import { useRestartCounts } from '@/features/containers/api/use-restart-counts'

it('keeps restart counts for overlapping viewports when the previous request finishes last', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const client = createQueryClient()
  const node = document.createElement('div')
  const root = createRoot(node)
  const rows = ['a', 'b', 'c'].map((id) => ({
    id,
    name: id,
    state: 'running',
    status: 'Up',
    image: 'web',
    stack: '',
    ports: '',
    volumes: [],
    created_at: '',
    created_ago: '',
  }))
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  const read = vi.spyOn(commands, 'listContainersRestartCounts').mockImplementation(async (_, ids) => {
    const slow = ids.includes('b') && !ids.includes('c')
    if (slow) await delayed
    return ids.map((container_id) => ({ container_id, restart_count: slow ? 1 : 2 }))
  })
  function Viewport({ ids }: { ids: string[] }) {
    const counts = useRestartCounts('dev', rows, ids, true)
    return <span>{ids.map((id) => counts?.get(id) ?? '-').join(',')}</span>
  }
  const show = (ids: string[]) =>
    act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <Viewport ids={ids} />
        </QueryClientProvider>
      )
    })
  try {
    await show(['a'])
    await vi.waitFor(() => expect(node.textContent).toBe('2'))
    await show(['a', 'b'])
    expect(read).toHaveBeenCalledTimes(2)
    await show(['b', 'c'])
    await vi.waitFor(() => expect(node.textContent).toBe('2,2'))
    release()
    await vi.waitFor(() => expect(client.isFetching()).toBe(0))
    expect(node.textContent).toBe('2,2')
  } finally {
    release()
    act(() => root.unmount())
    client.clear()
    read.mockRestore()
    vi.unstubAllGlobals()
  }
})
