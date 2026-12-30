import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Terminal } from '@xterm/xterm'
import * as fonts from '@/themes/xtermjs/fonts'
import { WebglAddon } from '@xterm/addon-webgl'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppSettingsProvider } from '@/app/settings-provider'
import { useAppSettings, type TerminalFrontend } from '@/app/settings-store'
import { useTerminalRenderer } from '@/features/terminal/ui/use-terminal-renderer'
import { useTerminalSession } from '@/features/terminal/ui/use-terminal-session'

// xterm probes canvas support at import time, before JSDOM can mount a terminal.
const context = vi.hoisted(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null))
context.mockRestore()

const webgl = vi.hoisted(() => ({
  activate: vi.fn(),
  dispose: vi.fn(),
  unsubscribe: vi.fn(),
  onContextLoss: vi.fn((_listener: () => void) => ({ dispose: webgl.unsubscribe })),
}))

vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: vi.fn(
    class {
      activate = webgl.activate
      dispose = webgl.dispose
      onContextLoss = webgl.onContextLoss
    }
  ),
}))

let root: Root
let select: (frontend: TerminalFrontend) => void

function Probe() {
  const session = useTerminalSession('env', undefined, '/bin/sh', '')
  const { updateTerminalSettings } = useAppSettings()
  select = (frontend) => act(() => updateTerminalSettings({ frontend }))
  useTerminalRenderer(session)
  return <div ref={session.terminalMountRef} />
}

function mount(frontend: TerminalFrontend = 'xterm-webgl') {
  const saved = JSON.stringify({ terminal: { frontend, ligatures: false } })
  vi.stubGlobal('localStorage', { getItem: () => saved, setItem: vi.fn() })
  act(() =>
    root.render(
      <AppSettingsProvider>
        <Probe />
      </AppSettingsProvider>
    )
  )
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(Terminal.prototype, 'open').mockImplementation(() => {})
  root = createRoot(document.createElement('div'))
})

afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('releases WebGL once on context loss and keeps DOM until WebGL is selected again', () => {
  mount()
  const [loseContext] = webgl.onContextLoss.mock.calls[0]
  loseContext()
  expect(webgl.unsubscribe).toHaveBeenCalledOnce()
  expect(webgl.dispose).toHaveBeenCalledOnce()
  select('xterm-dom')
  expect(WebglAddon).toHaveBeenCalledOnce()
  expect(webgl.dispose).toHaveBeenCalledOnce()
  select('xterm-webgl')
  expect(webgl.activate).toHaveBeenCalledTimes(2)
  act(() => root.render(null))
  expect(webgl.unsubscribe).toHaveBeenCalledTimes(2)
  expect(webgl.dispose).toHaveBeenCalledTimes(2)
})

it('unloads the active renderer when switching to DOM without reopening the terminal', () => {
  mount('xterm-dom')
  expect(WebglAddon).not.toHaveBeenCalled()
  select('xterm-webgl')
  select('xterm-dom')
  expect(Terminal.prototype.open).toHaveBeenCalledOnce()
  expect(webgl.dispose).toHaveBeenCalledOnce()
  expect(webgl.unsubscribe).toHaveBeenCalledOnce()
})

it('uses DOM when WebGL construction fails', () => {
  const error = new Error('WebGL unsupported')
  vi.mocked(WebglAddon).mockImplementationOnce(function () {
    throw error
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  mount()
  expect(warn).toHaveBeenCalledWith(expect.any(String), error)
  expect(webgl.activate).not.toHaveBeenCalled()
  select('xterm-dom')
  expect(Terminal.prototype.open).toHaveBeenCalledOnce()
})

it('cleans up an addon that failed to activate and keeps the terminal open', () => {
  const error = new Error('WebGL unavailable')
  webgl.activate.mockImplementationOnce(() => {
    throw error
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  mount()
  expect(warn).toHaveBeenCalledWith(expect.any(String), error)
  expect(webgl.dispose).toHaveBeenCalledOnce()
  expect(webgl.onContextLoss).not.toHaveBeenCalled()
  act(() => root.render(null))
  expect(webgl.dispose).toHaveBeenCalledOnce()
})

it('registers Source Code Pro before measuring a terminal opened directly', async () => {
  const previous = Object.getOwnPropertyDescriptor(document, 'fonts')
  const load = vi.fn().mockResolvedValue([])
  const ensure = vi.spyOn(fonts, 'ensureSourceCodePro').mockResolvedValue(undefined)
  Object.defineProperty(document, 'fonts', { configurable: true, value: { check: () => true, load } })
  try {
    await act(async () => mount('xterm-dom'))
    expect(ensure).toHaveBeenCalledOnce()
    expect(load).toHaveBeenCalledWith(expect.stringContaining(fonts.BUNDLED_TERMINAL_FONT), 'W')
    expect(ensure).toHaveBeenCalledBefore(load)
  } finally {
    if (previous) Object.defineProperty(document, 'fonts', previous)
    else Reflect.deleteProperty(document, 'fonts')
  }
})
