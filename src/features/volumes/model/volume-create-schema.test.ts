import { expect, it } from 'vitest'
import {
  volumeCreateDefaultValues,
  volumeCreateFormSchema,
  volumeDriverOptions,
} from '@/features/volumes/model/volume-create-schema'

it('validates NFS paths and skips hidden options on local volumes', () => {
  const nfs = {
    ...volumeCreateDefaultValues(),
    name: 'data',
    enableNfs: true,
    nfsAddr: 'nas.local',
    nfsMount: '/data',
    nfsVersion: '4.1',
    nfsOptions: 'rw, tcp, ',
  }
  expect(volumeDriverOptions(nfs)).toEqual({ type: 'nfs', o: 'addr=nas.local,nfsvers=4.1,rw,tcp', device: ':/data' })
  expect(volumeCreateFormSchema.safeParse({ ...nfs, nfsMount: 'relative' }).success).toBe(false)
  expect(volumeDriverOptions({ ...nfs, enableNfs: false })).toBeNull()
  expect(volumeCreateFormSchema.safeParse({ ...nfs, options: [{ key: 'device', value: '/tmp' }] }).success).toBe(false)
  expect(volumeDriverOptions({ ...nfs, options: [{ key: 'custom', value: '1' }] })).toMatchObject({
    type: 'nfs',
    custom: '1',
    device: ':/data',
  })
})
