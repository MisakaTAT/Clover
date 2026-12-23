import { expect, it } from 'vitest'
import { networkCreateDefaultValues, networkCreateFormSchema } from '@/features/networks/model/network-create-schema'

it('requires a valid subnet and matching address family when setting a gateway', () => {
  const defaults = { ...networkCreateDefaultValues(), name: 'lan' }
  const valid = (subnet: string, gateway: string) =>
    networkCreateFormSchema.safeParse({ ...defaults, subnet, gateway }).success
  expect(valid('', '')).toBe(true)
  expect(valid('', '172.22.0.1')).toBe(false)
  expect(valid('172.22.0.0/36', '')).toBe(false)
  expect(valid('172.22.0.0/16', '172.22.0.1')).toBe(true)
  expect(valid('fd00::/64', '172.22.0.1')).toBe(false)
  expect(valid('fd00::/64', 'fd00::1')).toBe(true)
  expect(networkCreateFormSchema.safeParse({ ...defaults, name: ' host ' }).success).toBe(false)
})
