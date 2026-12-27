import { QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useVisibleAppIcons } from '@/features/appstore/api/use-appstore'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { commands } from '@/types/app-bindings'

it('keeps single icon results distinct from batches and refreshes placeholders after sync', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const client = createQueryClient()
  const node = document.createElement('div')
  const root = createRoot(node)
  const icons = vi
    .spyOn(commands, 'getAppIcons')
    .mockResolvedValueOnce({ one: 'first' })
    .mockResolvedValueOnce({ two: '' })
    .mockResolvedValueOnce({ one: 'new', two: 'second' })
  function Preview({ keys }: { keys: string[] }) {
    const visible = useVisibleAppIcons('source', keys)
    return <>{[...visible.values()].join(',')}</>
  }
  const render = (keys: string[]) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Preview keys={keys} />
        </QueryClientProvider>
      )
    )
  try {
    await render(['one'])
    await vi.waitFor(() => expect(client.getQueryData(qk.appIcon('source', 'one'))).toBe('first'))
    await render(['one', 'two'])
    expect(icons).toHaveBeenLastCalledWith('source', ['two'])
    expect(client.getQueryData(qk.appIcon('source', 'two'))).toBe('')
    await act(async () => {
      await client.invalidateQueries({ queryKey: qk.appIcons('source') })
    })
    expect(icons).toHaveBeenLastCalledWith('source', ['one', 'two'])
    await render(['one', 'two'])
    expect(node.textContent).toBe('new,second')
  } finally {
    act(() => root.unmount())
    client.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
