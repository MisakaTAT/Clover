import { expect, it } from 'vitest'
import type { PortForward } from '@/types/app-bindings'
import {
  conflicts,
  duplicateDraft,
  endpoint,
  formatSpeed,
  groupForwards,
  localAddress,
  matchesStatus,
  selectVisible,
  webUrl,
} from '@/features/port-forward/model/forward-state'

function rule(overrides: Partial<PortForward> = {}): PortForward {
  return {
    id: 'a',
    environment_id: 'dev',
    container_id: 'abcdef123456',
    container_name: 'app',
    container_port: 80,
    local_port: 0,
    bound_port: 5001,
    bind_address: '127.0.0.1',
    status: 'listening',
    target: null,
    last_error: null,
    auto_start: true,
    ...overrides,
  }
}

it.each([
  ['listening', 'listening'],
  ['starting', null],
  ['reconnecting', 'issues'],
  ['failed', 'issues'],
  ['transfer_failed', 'issues'],
  ['stopped', 'stopped'],
] as const)('filters the backend state %s without inferring it from auto-start', (status, filter) => {
  const r = rule({ status })
  expect(matchesStatus(r, 'all')).toBe(true)
  for (const key of ['listening', 'stopped', 'issues'] as const) expect(matchesStatus(r, key)).toBe(key === filter)
})
it('never includes hidden selections in group actions', () => {
  const a = rule(),
    b = rule({ id: 'b', environment_id: 'prod' }),
    c = rule({ id: 'c', status: 'stopped', bound_port: null })
  const visible = [a, b, c].filter((r) => matchesStatus(r, 'listening'))
  const groups = groupForwards(visible, [])
  expect(groups.map((g) => g.rules)).toEqual([[a], [b]])
  expect(selectVisible(groups[0].rules, new Set(['a', 'b', 'c']))).toEqual([a])
})
it('retains the SSH target but discards the source identity, assigned port, and auto-start on duplication', () => {
  expect(duplicateDraft(rule({ local_port: 3000 }))).toEqual({
    environment_id: 'dev',
    container_id: 'abcdef123456',
    container_port: 80,
    bind_address: '127.0.0.1',
  })
})
it('checks dynamic bindings, wildcards and fixed ports while ignoring the current rule', () => {
  const rules = [rule(), rule({ id: 'b', bind_address: '0.0.0.0', local_port: 8080, bound_port: null })]
  expect(conflicts(rules, undefined, '127.0.0.1', 0)).toBe(false)
  expect(conflicts(rules, 'a', '127.0.0.1', 5001)).toBe(false)
  expect(conflicts(rules, undefined, '127.0.0.1', 5001)).toBe(true)
  expect(conflicts(rules, undefined, '0.0.0.0', 5001)).toBe(true)
  expect(conflicts(rules, undefined, '127.0.0.1', 8080)).toBe(true)
  expect(conflicts(rules, undefined, '192.168.1.2', 5001)).toBe(false)
})
it('copies the actual endpoint and never presents port zero as usable', () => {
  expect(localAddress(rule())).toBe('127.0.0.1:5001')
  expect(localAddress(rule({ bound_port: null }))).toBeNull()
  expect(localAddress(rule({ bound_port: null, local_port: 9000 }))).toBe('127.0.0.1:9000')
  expect(localAddress(rule({ bind_address: '0.0.0.0' }))).toBe('localhost:5001')
  expect(endpoint('::1', 80)).toBe('[::1]:80')
})
it.each([
  [80, 'http'],
  [443, 'https'],
  [8443, 'https'],
  [8080, 'http'],
  [9001, 'http'],
  [5432, 'http'],
] as const)('opens bound addresses in the browser for any container port (%i)', (port, scheme) => {
  expect(webUrl(rule({ container_port: port }))).toBe(scheme + '://127.0.0.1:5001')
  expect(webUrl(rule({ container_port: port, bound_port: null, local_port: 8888 }))).toBeNull()
})
it.each([
  [null, '0 B/s'],
  [NaN, '0 B/s'],
  [-20, '0 B/s'],
  [123, '123 B/s'],
  [1500, '1.5 KB/s'],
  [2300000, '2.3 MB/s'],
] as const)('formats %s B/s', (input, expected) => expect(formatSpeed(input)).toBe(expected))
