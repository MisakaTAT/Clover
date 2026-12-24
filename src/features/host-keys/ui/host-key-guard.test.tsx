import { QueryClientProvider } from '@tanstack/react-query'
import { clearMocks } from '@tauri-apps/api/mocks'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { HostKeyGuard } from '@/features/host-keys/ui/host-key-guard'
import { createQueryClient } from '@/shared/api/query-client'
import { events, mockCommands } from '@/types/app-bindings'

vi.mock('@/shared/components/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

it('deduplicates a pending fingerprint and the matching event before trusting the next host', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const first = { host: 'first.local', port: 22, fingerprint: 'first' }
  const next = { host: 'other.local', port: 2222, fingerprint: 'new-key' }
  const cancelled = { host: 'cancelled.local', port: 22, fingerprint: 'cancel' }
  const ipc = mockCommands({
    listPendingHostKeys: () => [first, cancelled],
    trustHostKey: () => null,
    dismissHostKey: () => null,
  })
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const confirm = () =>
    act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!.click())
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <HostKeyGuard />
        </QueryClientProvider>
      )
    )
    expect(document.body.textContent).toContain(first.host)
    ipc.clear()
    await act(async () => {
      await events.hostKeyPromptRequired.emit({ prompt: { ...first, host: 'FIRST.local' } })
      await events.hostKeyPromptRequired.emit({ prompt: { ...next, known_fingerprint: 'old-key' } })
    })
    expect(ipc.calls).toEqual([])
    await confirm()
    expect(document.body.textContent).toContain(cancelled.host)
    await act(async () => document.querySelector<HTMLButtonElement>('[data-slot=alert-dialog-cancel]')!.click())
    expect(document.body.textContent).toContain(i18n.t('ui.hostKeyGuard.changedTitle'))
    expect(document.body.textContent).toContain('old-key')
    expect(document.body.textContent).toContain(next.fingerprint)
    await confirm()
    expect(ipc.calls).toEqual([
      { command: 'trustHostKey', args: first },
      { command: 'dismissHostKey', args: cancelled },
      { command: 'trustHostKey', args: next },
    ])
  } finally {
    await act(async () => root.unmount())
    client.clear()
    clearMocks()
    vi.unstubAllGlobals()
  }
})
