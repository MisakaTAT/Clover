import { z } from '@/shared/lib/zod'
import { driverOptionsSchema, trimmedRequiredString } from '@/shared/lib/form-zod'

export const networkDrivers = ['bridge', 'overlay', 'macvlan', 'ipvlan'] as const

export function isBuiltInNetwork(name: string) {
  return ['bridge', 'host', 'none'].includes(name)
}

export const networkCreateFormSchema = z
  .object({
    name: trimmedRequiredString('ui.validation.networkName'),
    driver: z.enum(networkDrivers),
    subnet: z.string().trim(),
    gateway: z.string().trim(),
    internal: z.boolean(),
    attachable: z.boolean(),
    enableIpv6: z.boolean(),
    options: driverOptionsSchema,
  })
  .superRefine(({ name, subnet, gateway }, ctx) => {
    if (isBuiltInNetwork(name)) ctx.addIssue({ code: 'custom', path: ['name'], message: 'ui.networks.reserved' })
    if (!subnet && gateway) ctx.addIssue({ code: 'custom', path: ['subnet'], message: 'ui.networks.subnetRequired' })
    if (!subnet) return
    const v6 = subnet.includes(':')
    if (!(v6 ? z.cidrv6() : z.cidrv4()).safeParse(subnet).success)
      ctx.addIssue({ code: 'custom', path: ['subnet'], message: 'ui.networks.invalidSubnet' })
    if (gateway && !(v6 ? z.ipv6() : z.ipv4()).safeParse(gateway).success)
      ctx.addIssue({
        code: 'custom',
        path: ['gateway'],
        message: v6 ? 'ui.validation.ipv6Format' : 'ui.validation.ipv4Format',
      })
  })

export type NetworkCreateFormValues = z.infer<typeof networkCreateFormSchema>

export const networkCreateDefaultValues = (): NetworkCreateFormValues => ({
  name: '',
  driver: 'bridge',
  subnet: '',
  gateway: '',
  internal: false,
  attachable: false,
  enableIpv6: false,
  options: [],
})
