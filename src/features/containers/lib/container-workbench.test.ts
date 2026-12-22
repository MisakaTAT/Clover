import { describe, it, expect } from 'vitest'
import {
  isSensitive,
  runFormFromSpec,
  selectedContainers,
  splitEntry,
} from '@/features/containers/lib/container-workbench'
import { buildRunParamsFromForm } from '@/features/containers/lib/docker-run-cli'
import { runContainerFormSchema, runFormValuesToBuildArgs } from '@/features/containers/model/run-container-schema'
import type { RunContainer } from '@/types/app-bindings'

describe('container workbench', () => {
  it('keeps equals signs and masks secret keys case-insensitively', () => {
    expect(splitEntry('TOKEN=abc==')).toEqual({ key: 'TOKEN', value: 'abc==' })
    for (const key of ['TOKEN', 'api_key', 'Password', 'DB_SECRET']) expect(isSensitive(key)).toBe(true)
    expect(isSensitive('PATH')).toBe(false)
  })
  it('round trips values without shell tokenization and adds a suffix only for duplicates', () => {
    const spec: RunContainer = {
      name: 'web',
      image: 'web:v1',
      restart_policy: 'on-failure',
      restart_max_retry: 3,
      env: ['TOKEN=a=b '],
      labels: ['project=one'],
      command: ['echo', ' a b ', ''],
      entrypoint: ['sh', '-c'],
      ports: [{ container_port: 80, host_port: 8080, host_ip: '127.0.0.1', protocol: 'tcp' }],
      volumes: [{ host_path: 'data', container_path: '/data', read_only: true }],
      network: 'app',
      ipv4_address: '172.18.1.2',
      memory_mb: 512,
      cpu_quota_cores: 0.5,
      cpu_shares: 128,
      privileged: true,
      tty: true,
      open_stdin: true,
    }
    const form = runContainerFormSchema.parse(runFormFromSpec(spec, false))
    expect(buildRunParamsFromForm(runFormValuesToBuildArgs(form))).toMatchObject(spec)
    expect(runFormFromSpec(spec, true).name).toBe('web-copy')
    expect(spec.name).toBe('web')
  })
  it('excludes filtered and deleted rows from a batch', () => {
    expect(selectedContainers([{ id: 'a' }, { id: 'b' }], new Set(['b', 'hidden', 'deleted']))).toEqual([{ id: 'b' }])
  })
})
