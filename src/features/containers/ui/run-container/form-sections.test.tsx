import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useForm } from 'react-hook-form'
import { it, expect, vi } from 'vitest'
import i18n from '@/app/i18n'
import {
  runContainerFormDefaultValues,
  type RunContainerFormValues,
} from '@/features/containers/model/run-container-schema'
import { CommandAndEnvFields } from '@/features/containers/ui/run-container/command-and-env-fields'
import { RuntimeFields } from '@/features/containers/ui/run-container/runtime-fields'
import { NetworkAndMountFields } from '@/features/containers/ui/run-container/network-and-mount-fields'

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
      <CommandAndEnvFields form={form} />
      <RuntimeFields form={form} />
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
    expect(node.textContent).toContain(i18n.t('ui.run.networkDefaultHint'))
    await act(async () => node.querySelector<HTMLButtonElement>('#load')!.click())
    expect(node.textContent).toContain(i18n.t('ui.run.networkCustomHint'))
    expect(value('commandArgs.0.value')).toBe('serve')
    expect(value('envEntries.0.value')).toBe('worker')
    expect(value('restartMaxRetry')).toBe('3')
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
