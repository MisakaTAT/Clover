import { expect, it, vi } from 'vitest'
import { commands, type DockerEngineInfo } from '@/types/app-bindings'
import { createQueryClient } from '@/shared/api/query-client'
import { dockerAccessOptions, dockerHealthInterval } from '@/features/engine/api/use-docker-access'
import { prefetchEnvironmentHealth } from '@/features/environments/api/use-environments'

it('backs off across independent health polls and resets on success', async () => {
  vi.useFakeTimers()
  const client = createQueryClient()
  client.setDefaultOptions({ queries: { gcTime: Infinity } })
  const options = dockerAccessOptions('env')
  const probe = vi.spyOn(commands, 'checkDockerAccess').mockRejectedValue(new Error('offline'))
  vi.spyOn(commands, 'getDockerInfo').mockRejectedValue(new Error('offline'))
  const delay = () => dockerHealthInterval(client.getQueryCache().find({ queryKey: options.queryKey })!)
  try {
    for (const seconds of [30, 60, 120, 240, 300, 300]) {
      await client.prefetchQuery(options)
      expect(delay()).toBe(seconds * 1000)
      vi.advanceTimersByTime(seconds * 1000 - 1)
      prefetchEnvironmentHealth(client, 'env')
      expect(client.isFetching()).toBe(0)
      vi.advanceTimersByTime(1)
    }
    probe.mockResolvedValueOnce({} as DockerEngineInfo)
    await client.prefetchQuery(options)
    expect(delay()).toBe(30_000)
    await client.prefetchQuery({ ...options, staleTime: 0 })
    expect(delay()).toBe(30_000)
    probe.mockRejectedValueOnce({ kind: 'auth', code: 'ssh.host_key_unknown' })
    await client.prefetchQuery(options)
    expect(delay()).toBe(false)
    for (const error of [
      { kind: 'permission', code: 'docker.permission_denied' },
      { kind: 'auth', code: 'ssh.public_key_auth_failed' },
      { kind: 'validation', code: 'docker.socket_path_empty' },
      { kind: 'unavailable', code: 'ssh.host_key_changed' },
    ]) {
      probe.mockRejectedValueOnce(error)
      await client.prefetchQuery(options)
      expect(delay()).toBe(false)
    }
  } finally {
    client.clear()
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})
