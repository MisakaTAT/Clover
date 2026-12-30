import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { commands, type TerminalEvent } from '@/types/app-bindings'
import { useTerminalSession } from '@/features/terminal/ui/use-terminal-session'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('closes a late session after switching environments and drops queued input after disconnect', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { transformCallback: () => 1 })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  let session!: ReturnType<typeof useTerminalSession>
  function Probe({ id }: { id: string }) {
    session = useTerminalSession(id, undefined, '/bin/sh', '')
    return null
  }
  const root = createRoot(document.createElement('div'))
  const close = vi.spyOn(commands, 'closeTerminal').mockResolvedValue(null)
  const write = vi.spyOn(commands, 'writeTerminal').mockResolvedValue(null)
  let resolve!: (id: string) => void
  let old!: (event: TerminalEvent | ArrayBuffer) => void
  let current!: (event: TerminalEvent | ArrayBuffer) => void
  const open = vi.spyOn(commands, 'openTerminal').mockImplementation(async (envId, _cols, _rows, channel) => {
    channel.onmessage({ type: 'ready' })
    if (envId === 'first') {
      old = (event) => channel.onmessage(event)
      return new Promise<string>((done) => {
        resolve = done
      })
    }
    current = (event) => channel.onmessage(event)
    return 'current'
  })
  try {
    act(() => root.render(<Probe key="first" id="first" />))
    let pending!: Promise<void>
    act(() => {
      pending = session.connect()
      void session.connect()
    })
    expect(open).toHaveBeenCalledTimes(1)
    act(() => root.render(<Probe key="second" id="second" />))
    const termWrite = vi.fn()
    session.xtermRef.current = { write: termWrite } as never
    await act(async () => session.connect())
    expect(session.phase).toBe('connected')
    act(() => {
      current(new Uint8Array([104, 105]).buffer)
    })
    expect(termWrite).toHaveBeenLastCalledWith(new Uint8Array([104, 105]))
    await act(async () => {
      resolve('late')
      await pending
      old({ type: 'closed' })
    })
    expect(close).toHaveBeenCalledWith('late')
    expect(session.phase).toBe('connected')
    await act(async () => {
      session.handleTerminalData('a')
    })
    expect(write).toHaveBeenCalledWith('current', [97])
    await act(async () => {
      session.handleTerminalData('b')
      session.endSession()
    })
    expect(write).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledWith('current')
    expect(session.phase).toBe('disconnected')
  } finally {
    act(() => root.unmount())
  }
})
