import { QueryObserver } from '@tanstack/react-query'
import { clearMocks } from '@tauri-apps/api/mocks'
import { expect, it, vi } from 'vitest'
import { Deployment, startDeployment } from '@/features/stacks/model/deployment'
import { discardTasks } from '@/features/tasks/model/tasks'
import { createQueryClient } from '@/shared/api/query-client'
import { qk } from '@/shared/api/query-keys'
import { mockCommands } from '@/types/app-bindings'

it('refreshes only the upgraded environment and keeps form secrets out of task retries', async () => {
  const client = createQueryClient()
  const request = {
    kind: 'upgrade_app',
    input: { stack_id: 'app', version: '2', env_values: { TOKEN: 'fixture' } },
  } as const
  const upgrade = new Deployment('env', 'app', request)
  for (const env of ['env', 'other']) {
    client.setQueryData(qk.appstoreUpdates(env), [])
    client.setQueryData(qk.stackDetail(env, 'app'), {})
  }
  mockCommands({
    startDeployment: ({ output }) => {
      output.onmessage({ type: 'saved' })
      output.onmessage({ type: 'done', payload: null })
      return 'upgrade'
    },
  })
  try {
    expect(await upgrade.start(client, request).ready).toEqual({ started: true })
    expect(upgrade.saved).toBe(true)
    expect(upgrade.stackId).toBe('app')
    expect(upgrade.retryRequest).toBeUndefined()
    for (const env of ['env', 'other']) {
      expect(client.getQueryState(qk.appstoreUpdates(env))?.isInvalidated).toBe(env === 'env')
      expect(client.getQueryState(qk.stackDetail(env, 'app'))?.isInvalidated).toBe(env === 'env')
    }
  } finally {
    client.clear()
    discardTasks('env')
    clearMocks()
  }
})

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
