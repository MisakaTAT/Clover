import { expect, it } from 'vitest'
import { applyPreset, presets, registryFields, registrySchema } from '@/features/registries/model/registry-form'

it('fills all six presets without copying credentials', () => {
  expect(presets.map((p) => applyPreset(p, 'preset').server_address)).toEqual([
    'docker.io',
    'ghcr.io',
    'registry.cn-hangzhou.aliyuncs.com',
    'ccr.ccs.tencentyun.com',
    'harbor.example.com',
    '',
  ])
  expect(applyPreset(presets[5], 'custom')).toEqual(registryFields())
  expect(applyPreset(presets[1], 'GHCR')).toMatchObject({ name: 'GHCR', password: '' })
})

it('validates registry origins and allows a blank password only when editing', () => {
  const fields = { ...applyPreset(presets[0], 'Hub'), username: 'alice' }
  expect(registrySchema(false).safeParse(fields).success).toBe(false)
  expect(registrySchema(true).safeParse(fields).success).toBe(true)
  for (const server_address of [
    'https://ghcr.io',
    'http://127.0.0.1:5000',
    'localhost:5000',
    'https://index.docker.io/v1/',
  ]) {
    expect(registrySchema(false).safeParse({ ...fields, password: 'test', server_address }).success).toBe(true)
  }
  for (const server_address of ['', 'user:pass@host', 'file:///path', 'https://host/team', 'host:70000', '..']) {
    expect(registrySchema(true).safeParse({ ...fields, server_address }).success).toBe(false)
  }
  expect(registrySchema(true).safeParse({ ...fields, name: ' ' }).success).toBe(false)
  expect(registrySchema(true).safeParse({ ...fields, username: ' ' }).success).toBe(false)
})
