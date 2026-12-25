import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import Terminal from '@/features/terminal/ui/terminal'

vi.mock('@/app/settings-store', () => ({ useAppSettings: () => ({ settings: { hotkeys: {} } }) }))
vi.mock('@/features/terminal/ui/use-terminal-renderer', () => ({
  useTerminalRenderer: () => ({ searchAddonRef: { current: null }, serializeAddonRef: { current: null } }),
}))

it('opens search and export from a connected SSH toolbar and disconnects the session', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.spyOn(commands, 'openTerminal').mockImplementation(async (_env, _cols, _rows, output) => {
    output.onmessage({ type: 'ready' })
    return 'ssh-session'
  })
  const close = vi.spyOn(commands, 'closeTerminal').mockResolvedValue(null)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  try {
    act(() => root.render(<Terminal envId="dev" />))
    await act(async () => node.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
    expect(node.textContent).toContain(i18n.t('ui.env.ssh'))
    expect(node.textContent).not.toContain('/bin/sh')
    act(() => node.querySelector<HTMLButtonElement>('button[aria-pressed=false]')!.click())
    expect(node.querySelector('input[name=terminal-search]')).toBe(document.activeElement)
    expect(node.querySelector(`[aria-label="${i18n.t('ui.common.export')}"]`)).toBeTruthy()
    act(() =>
      Array.from(node.querySelectorAll('button'))
        .find((b) => b.textContent === i18n.t('ui.workbench.disconnect'))!
        .click()
    )
    expect(close).toHaveBeenCalledWith('ssh-session')
    expect(node.textContent).toContain(i18n.t('ui.terminal.reconnect'))
    expect(node.querySelector('input[name=terminal-search]')).toBeNull()
  } finally {
    act(() => root.unmount())
    node.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
