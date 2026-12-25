import { expect, it } from 'vitest'
import { sshHosts } from '@/features/environments/api/use-environments'
import { matchEnvironments, probeEnvironmentId } from '@/features/host-keys/model/host-key'

it('associates keys with every SSH hop once per environment, including IPv6 and default ports', () => {
  const connection = {
    kind: 'ssh',
    host: 'app',
    port: 2200,
    username: 'alice',
    auth: { type: 'agent' },
    proxy_jump: 'alice@GW:2222, relay, bob@[2001:db8::1]:2223, [::1], relay',
  } as const
  const hosts = sshHosts([
    { id: 'dev', name: 'Dev', connection },
    { id: 'prod', name: 'Prod', connection: { ...connection, host: 'relay', port: 22, proxy_jump: null } },
    { id: 'local', name: 'Local', connection: { kind: 'local' } },
  ])
  const linked = (host: string, port: number) =>
    matchEnvironments({ host, port, fingerprint: 'key' }, hosts).map((env) => env.id)
  expect(hosts).toHaveLength(2)
  expect(linked('app', 2200)).toEqual(['dev'])
  expect(linked('gw', 2222)).toEqual(['dev'])
  expect(linked('relay', 22)).toEqual(['dev', 'prod'])
  expect(linked('2001:db8::1', 2223)).toEqual(['dev'])
  expect(linked('::1', 22)).toEqual(['dev'])
  expect(linked('gw', 22)).toEqual([])
  expect(linked('unrelated', 22)).toEqual([])
  expect(probeEnvironmentId({ host: 'relay', port: 22, fingerprint: 'key' }, hosts)).toBe('prod')
  expect(probeEnvironmentId({ host: 'gw', port: 2222, fingerprint: 'key' }, hosts)).toBeUndefined()
})
