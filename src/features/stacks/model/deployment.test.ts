import { QueryObserver } from '@tanstack/react-query'
import { clearMocks } from '@tauri-apps/api/mocks'
import { expect, it, vi } from 'vitest'
import { startDeployment } from '@/features/stacks/model/deployment'
import { discardTasks } from '@/features/tasks/model/tasks'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { mockCommands } from '@/types/app-bindings'

it('refreshes an active stack detail only once when deployment finishes', async () => {
  const client = createQueryClient()
  const queryKey = qk.stackDetail('env', 'app')
  client.setQueryData(queryKey, 'old')
  const queryFn = vi.fn(async () => 'new')
  const unsubscribe = new QueryObserver(client, { queryKey, queryFn }).subscribe(() => {})
  mockCommands({
    startDeployment: ({ output }) => {
      output.onmessage({ type: 'done', payload: null })
      return 'id'
    },
  })
  try {
    const task = startDeployment(client, 'env', 'app', { kind: 'up', stack_id: 'app', config: null })
    expect(await task?.ready).toEqual({ started: true })
    expect(queryFn).toHaveBeenCalledOnce()
  } finally {
    unsubscribe()
    client.clear()
    discardTasks('env')
    clearMocks()
  }
})
