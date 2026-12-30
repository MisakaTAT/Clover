import { expect, it } from 'vitest'
import { createQueryClient } from '@/shared/api/query-client'
import { captureEnvironment } from '@/shared/api/environment-session'
import { qk } from '@/shared/api/query-keys'
import { resetEnvironment } from '@/features/environments/api/use-environments'

it('discards old host responses, including first loads without an abort listener', async () => {
  const client = createQueryClient()
  const queryKey = qk.volumes('dev')
  let resolve!: (result: string) => void
  const old = client
    .fetchQuery({
      queryKey,
      queryFn: () =>
        new Promise<string>((done) => {
          resolve = done
        }),
    })
    .catch(() => null)
  client.setQueryData(qk.images('dev'), ['old'])
  client.setQueryData(qk.volumes('other'), ['keep'])
  const oldMutation = captureEnvironment(client, 'dev')
  await resetEnvironment(client, 'dev')
  expect(oldMutation()).toBe(false)
  expect(captureEnvironment(client, 'dev')()).toBe(true)
  expect(client.getQueryData(qk.images('dev'))).toBeUndefined()
  await client.fetchQuery({ queryKey, queryFn: async () => 'new' })
  resolve('old')
  await old
  expect(client.getQueryData(queryKey)).toBe('new')
  expect(client.getQueryData(qk.volumes('other'))).toEqual(['keep'])
  client.clear()
})
