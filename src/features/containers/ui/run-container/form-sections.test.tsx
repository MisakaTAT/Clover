import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useForm } from 'react-hook-form'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import {
  runContainerFormDefaultValues,
  type RunContainerFormValues,
} from '@/features/containers/model/run-container-schema'
import { CommandFields, EnvFields } from '@/features/containers/ui/run-container/command-and-env-fields'
import { RuntimeFields, RestartFields } from '@/features/containers/ui/run-container/runtime-fields'
import { NetworkAndMountFields } from '@/features/containers/ui/run-container/network-and-mount-fields'

import {
  NetworkStorageFields,
  ResourceFields,
  HealthFields,
} from '@/features/containers/ui/run-container/advanced-fields'

function Probe() {
  const form = useForm<RunContainerFormValues>({ defaultValues: runContainerFormDefaultValues })
  return (
    <>
      <button
        id="load"
        onClick={() =>
          form.reset({
            ...runContainerFormDefaultValues,
            network: 'backend',
            ipv4Address: '172.20.0.100',
            ipv6Address: 'fd00::100',
            dns: ['1.1.1.1', '8.8.8.8'],
            tmpfs: [{ key: '/cache', value: 'size=32m' }],
            devices: [{ hostPath: '/dev/video0', containerPath: '/dev/video1', permissions: 'rw' }],
            healthInterval: '10s',
            logOptions: [{ key: 'max-size', value: '20m' }],
            commandMode: 'args',
            commandArgs: [{ value: 'serve' }],
            restartPolicy: 'on-failure',
            envEntries: [{ key: 'MODE', value: 'worker' }],
            restartMaxRetry: '3',
          })
        }
      >
        Load
      </button>
      <NetworkAndMountFields form={form} networks={[]} networksLoading={false} />
      <CommandFields form={form} />
      <EnvFields form={form} />
      <RestartFields form={form} />
      <RuntimeFields form={form} />
      <NetworkStorageFields form={form} />
      <ResourceFields form={form} />
      <HealthFields form={form} />
    </>
  )
}

it('applies a replacement container spec across all form sections and keeps edits independent', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  const root = createRoot(node)
  const value = (name: string) => node.querySelector<HTMLInputElement>('input[name="' + name + '"]')?.value
  try {
    await act(async () => root.render(<Probe />))
    expect(value('ipv4Address')).toBeUndefined()
    await act(async () => node.querySelector<HTMLButtonElement>('#load')!.click())
    expect(node.textContent).toContain(i18n.t('ui.run.networkCustomHint'))
    expect(value('ipv4Address')).toBe('172.20.0.100')
    expect(value('ipv6Address')).toBe('fd00::100')
    expect(value('commandArgs.0.value')).toBe('serve')
    expect(value('envEntries.0.value')).toBe('worker')
    expect(value('restartMaxRetry')).toBe('3')
    expect(node.querySelector<HTMLTextAreaElement>('textarea[name="dns"]')?.value).toBe('1.1.1.1\n8.8.8.8')
    expect(value('devices.0.containerPath')).toBe('/dev/video1')
    expect(value('tmpfs.0.key')).toBe('/cache')
    expect(value('healthInterval')).toBe('10s')
    expect(value('logOptions.0.value')).toBe('20m')
    const add = Array.from(node.querySelectorAll('button')).find((el) =>
      el.textContent?.includes(i18n.t('ui.run.addPortMapping'))
    )
    await act(async () => add!.click())
    expect(value('ports.0.containerPort')).toBe('80')
    expect(value('envEntries.0.value')).toBe('worker')
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
