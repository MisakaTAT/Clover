import { normalizeRegistryHost } from '@/shared/lib/docker-image-ref'
import { z } from '@/shared/lib/zod'
import type { CreateRegistryInput, RegistrySummary } from '@/types/app-bindings'

export const presets = [
  { label: 'Docker Hub', address: 'docker.io' },
  { label: 'GHCR', address: 'ghcr.io' },
  { key: 'ui.registries.aliyun', address: 'registry.cn-hangzhou.aliyuncs.com' },
  { key: 'ui.registries.tencent', address: 'ccr.ccs.tencentyun.com' },
  { label: 'Harbor', address: 'harbor.example.com' },
  { key: 'ui.common.custom', address: '' },
] as const

export function registryFields(row?: RegistrySummary): CreateRegistryInput {
  return {
    name: row?.name ?? '',
    server_address: row?.server_address ?? '',
    username: row?.username ?? '',
    password: '',
    is_default: row?.is_default ?? false,
  }
}

export function applyPreset(preset: (typeof presets)[number], label: string): CreateRegistryInput {
  return { ...registryFields(), name: preset.address ? label : '', server_address: preset.address }
}

function validAddress(address: string) {
  if (!/^(?:https?:\/\/)?(?:[\w.-]+|\[[\da-f:]+\])(?::\d+)?(?:\/v[12])?\/?$/i.test(address) || address.includes('_'))
    return false
  try {
    const url = new URL(address.includes('://') ? address : 'https://' + address)
    return (
      url.hostname.split('.').every((part) => part && !part.startsWith('-') && !part.endsWith('-')) &&
      !(url.protocol === 'http:' && normalizeRegistryHost(url.host) === 'docker.io')
    )
  } catch {
    return false
  }
}

export const registrySchema = (editing: boolean) =>
  z.object({
    name: z.string().trim().min(1, 'ui.validation.nameRequired'),
    server_address: z.string().trim().refine(validAddress, 'ui.validation.registryAddress'),
    username: z
      .string()
      .trim()
      .min(1, 'ui.validation.username')
      .regex(/^[^:]+$/, 'ui.validation.usernameColon'),
    password: editing ? z.string() : z.string().min(1, 'ui.validation.password'),
    is_default: z.boolean(),
  })
