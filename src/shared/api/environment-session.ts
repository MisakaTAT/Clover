import type { QueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'

// A mutation can outlive its workspace. Its callbacks must not write into a new connection.
const sessions = new WeakMap<QueryClient, Map<string, object>>()

export function captureEnvironment(client: QueryClient, envId: string) {
  let current = sessions.get(client)
  if (!current) {
    current = new Map()
    sessions.set(client, current)
  }
  const token = current.get(envId) ?? {}
  current.set(envId, token)
  return () => current.get(envId) === token
}

export async function clearEnvironment(client: QueryClient, envId: string, deleted = false) {
  sessions.get(client)?.delete(envId)
  const filters = { queryKey: qk.environment(envId) }
  await client.cancelQueries(filters)
  if (deleted) client.removeQueries(filters)
  else await client.resetQueries(filters)
}
