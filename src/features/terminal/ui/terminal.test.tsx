import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ISearchResultChangeEvent } from '@xterm/addon-search'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import * as dialogs from '@/shared/lib/file-dialogs'
import Terminal from '@/features/terminal/ui/terminal'

const xterm = {
  write: vi.fn(),
  focus: vi.fn(),
}

const search = {
  findNext: vi.fn(),
  findPrevious: vi.fn(),
  clearDecorations: vi.fn(),
  onDidChangeResults: vi.fn((_listener: (event: ISearchResultChangeEvent) => void) => ({ dispose: vi.fn() })),
}

vi.mock('@/app/settings-store', () => ({
  useAppSettings: () => ({ settings: { hotkeys: { openTerminalSearch: 'Mod+F' } } }),
}))
vi.mock('@/features/terminal/ui/use-terminal-renderer', () => ({
  useTerminalRenderer({ xtermRef }: { xtermRef: { current: typeof xterm | null } }) {
    useEffect(() => {
      xtermRef.current = xterm
      return () => {
        xtermRef.current = null
      }
    }, [xtermRef])
    return {
      searchAddonRef: { current: search },
      serializeAddonRef: { current: { serialize: () => 'demo', serializeAsHTML: () => '<pre>demo</pre>' } },
    }
  },
}))

async function mountTerminal(containerId?: string) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.spyOn(commands, 'resizeTerminal').mockResolvedValue(null)
  vi.spyOn(commands, 'openTerminal').mockImplementation(async (_env, _cols, _rows, output) => {
    output.onmessage({ type: 'ready' })
    return 'ssh-session'
  })
  vi.spyOn(commands, 'openContainerExecTerminal').mockImplementation(async (_env, _params, output) => {
    output.onmessage({ type: 'ready' })
    return 'exec-session'
  })
  const close = vi.spyOn(commands, 'closeTerminal').mockResolvedValue(null)
  const save = vi.spyOn(dialogs, 'saveTextFile').mockResolvedValue(false)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  onTestFinished(() => {
    act(() => root.unmount())
    node.remove()
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  act(() => root.render(<Terminal envId="dev" containerId={containerId} />))
  const mount = node.querySelector<HTMLElement>('[aria-haspopup=menu]')!
  const connect = () => act(async () => node.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
  async function openMenu() {
    await act(async () => {
      mount.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
    })
    const items = document.querySelectorAll<HTMLElement>('[role=menuitem]')
    return (label: string) => Array.from(items).find((item) => item.textContent.startsWith(label))!
  }
  async function choose(label: string) {
    const item = await openMenu()
    await act(async () => item(label).click())
  }
  await connect()
  expect(node.querySelector('button')).toBeNull()
  expect(node.querySelector('[aria-haspopup=menu]')).toBe(mount)
  return { choose, node, close, save }
}

it.each([
  { containerId: undefined, sessionId: 'ssh-session' },
  { containerId: 'container', sessionId: 'exec-session' },
])('opens search and export and disconnects $sessionId from the context menu', async ({ containerId, sessionId }) => {
  const { choose, node, close, save } = await mountTerminal(containerId)
  await choose(i18n.t('ui.terminal.exportTxt'))
  expect(save).toHaveBeenCalledWith('terminal.txt', 'demo')
  await choose(i18n.t('ui.terminal.exportHtml'))
  expect(save).toHaveBeenCalledWith('terminal.html', '<pre>demo</pre>')
  expect(node.querySelector('[role=search]')).toBeNull()
  await choose(i18n.t('ui.common.search'))
  const input = node.querySelector<HTMLInputElement>('input[name=terminal-search]')!
  const status = node.querySelector('[role=search] [role=status]')!
  expect(input).toBe(document.activeElement)
  expect(status.textContent).toBe('')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'ready')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(search.findNext).toHaveBeenLastCalledWith('ready', expect.objectContaining({ incremental: true }))
  const update = search.onDidChangeResults.mock.lastCall![0]
  act(() => update({ resultIndex: -1, resultCount: 0 }))
  expect(status.textContent).toBe(i18n.t('ui.terminal.noMatches'))
  act(() => update({ resultIndex: 1, resultCount: 3 }))
  expect(status.textContent).toBe('2 / 3')
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(search.findPrevious).toHaveBeenLastCalledWith('ready', expect.anything())
  expect(search.findNext).toHaveBeenLastCalledWith('')
  expect(node.querySelector('[role=search]')).toBeNull()
  await choose(i18n.t('ui.workbench.disconnect'))
  expect(close).toHaveBeenCalledWith(sessionId)
  expect(node.textContent).toContain(i18n.t('ui.terminal.reconnect'))
  expect(node.querySelector('input[name=terminal-search]')).toBeNull()
})
