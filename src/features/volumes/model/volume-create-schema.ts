import { z } from '@/shared/lib/zod'
import { driverOptionsMap, driverOptionsSchema, trimmedRequiredString } from '@/shared/lib/form-zod'

export const volumeCreateFormSchema = z
  .object({
    name: trimmedRequiredString('ui.validation.volumeName'),
    driver: z.string().trim(),
    options: driverOptionsSchema,
    enableNfs: z.boolean(),
    nfsAddr: z.string(),
    nfsVersion: z.string(),
    nfsMount: z.string(),
    nfsOptions: z.string(),
  })
  .superRefine((data, ctx) => {
    if (!data.enableNfs) return
    data.options.forEach(({ key }, index) => {
      if (['type', 'o', 'device'].includes(key))
        ctx.addIssue({ code: 'custom', message: 'ui.run.duplicateKey', path: ['options', index, 'key'] })
    })
    if (!data.nfsAddr.trim()) {
      ctx.addIssue({ code: 'custom', message: 'ui.validation.nfsAddr', path: ['nfsAddr'] })
    }
    if (!data.nfsMount.trim().startsWith('/')) {
      ctx.addIssue({ code: 'custom', message: 'ui.validation.nfsMount', path: ['nfsMount'] })
    }
  })

export type VolumeCreateFormValues = z.infer<typeof volumeCreateFormSchema>

export const volumeCreateDefaultValues = (): VolumeCreateFormValues => ({
  name: '',
  driver: 'local',
  options: [],
  enableNfs: false,
  nfsAddr: '',
  nfsVersion: '',
  nfsMount: '',
  nfsOptions: 'rw,noatime,rsize=8192,wsize=8192,tcp,timeo=14',
})

export function volumeDriverOptions(values: VolumeCreateFormValues) {
  const custom = driverOptionsMap(values.options)
  if (!values.enableNfs) return Object.keys(custom).length ? custom : null
  const version = values.nfsVersion.trim()
  const options = [
    'addr=' + values.nfsAddr.trim(),
    version && 'nfsvers=' + version,
    ...values.nfsOptions.split(',').map((option) => option.trim()),
  ]
  return { ...custom, type: 'nfs', o: options.filter(Boolean).join(','), device: ':' + values.nfsMount.trim() }
}
