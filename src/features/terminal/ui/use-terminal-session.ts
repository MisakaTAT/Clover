import { useCallback, useEffect, useRef, useState } from 'react'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal as XTerm } from '@xterm/xterm'
import i18n from '@/app/i18n'
import { useTerminalResize } from '@/features/terminal/ui/use-terminal-resize'
import { commands, type AppError, type TerminalEvent } from '@/types/app-bindings'
import { Channel } from '@tauri-apps/api/core'
import { readClipboardText } from '@/shared/lib/clipboard'
import { resolveAppError, toastAppError, type ResolvedAppError } from '@/shared/lib/errors'

const encoder = new TextEncoder()
export type ActiveTerminalPhase = 'connecting' | 'connected'
type Connection = { phase: 'disconnected' | ActiveTerminalPhase } | { phase: 'error'; terminalError: ResolvedAppError }

export function useTerminalSession(envId: string, containerId: string | undefined, shell: string, execUser: string) {
  const xtermRef = useRef<XTerm | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const backendSessionIdRef = useRef<string | null>(null)
  const inputQueue = useRef(Promise.resolve())
  const terminalMountRef = useRef<HTMLDivElement | null>(null)
  const connectInFlightRef = useRef(false)
  const envEpochRef = useRef(0)
  const [connection, setConnection] = useState<Connection>({ phase: 'disconnected' })
  const [wasEverConnected, setWasEverConnected] = useState(false)
  const termWrite = useCallback((data: string | Uint8Array) => {
    xtermRef.current?.write(data)
  }, [])

  const termFocus = useCallback(() => {
    if (terminalMountRef.current?.getClientRects().length) xtermRef.current?.focus()
  }, [])

  async function pasteClipboard() {
    if (!backendSessionIdRef.current) return
    // Clipboard access may outlive a visible tab or even a connection on the same xterm instance.
    const epoch = envEpochRef.current
    const isCurrent = () => epoch === envEpochRef.current && terminalMountRef.current?.getClientRects().length
    try {
      const text = await readClipboardText()
      if (text && isCurrent()) xtermRef.current?.paste(text)
    } catch (error) {
      if (isCurrent()) toastAppError(error, i18n.t('ui.terminal.pasteFailed'))
    }
  }

  const { sizeRef, fitTerminal, handleTerminalResize, clearBackendResizeSync, sendBackendResize, cancelFit } =
    useTerminalResize(xtermRef, fitAddonRef, backendSessionIdRef)
  const releaseSessionResources = useCallback(() => {
    envEpochRef.current++
    connectInFlightRef.current = false
    inputQueue.current = Promise.resolve()
    clearBackendResizeSync()
    const id = backendSessionIdRef.current
    backendSessionIdRef.current = null
    if (id)
      void commands.closeTerminal(id).catch((error) => console.error('Failed to close terminal session', { id, error }))
  }, [clearBackendResizeSync])

  const endSession = useCallback(
    (error?: AppError) => {
      releaseSessionResources()
      setConnection(error ? { phase: 'error', terminalError: resolveAppError(error) } : { phase: 'disconnected' })
      setWasEverConnected(true)
    },
    [releaseSessionResources]
  )

  useEffect(() => releaseSessionResources, [releaseSessionResources])
  const handleTerminalData = useCallback((data: string) => {
    const id = backendSessionIdRef.current
    if (!id) return
    // Serialize writes so a large paste cannot overtake an earlier keystroke.
    inputQueue.current = inputQueue.current
      .then(async () => {
        if (backendSessionIdRef.current === id) await commands.writeTerminal(id, Array.from(encoder.encode(data)))
      })
      .catch((error) => console.error('Failed to write terminal input', { sessionId: id, error }))
  }, [])
  const connect = useCallback(async () => {
    if (connectInFlightRef.current || backendSessionIdRef.current) return

    connectInFlightRef.current = true
    setConnection({ phase: 'connecting' })

    const epochAtStart = envEpochRef.current
    const isStale = () => epochAtStart !== envEpochRef.current
    // The channel may deliver a message before the open command resolves.
    const pending: unknown[] = []
    const receive = (msg: unknown) => {
      if (isStale()) return
      if (!backendSessionIdRef.current) {
        pending.push(msg)
        return
      }
      if (msg instanceof ArrayBuffer) {
        termWrite(new Uint8Array(msg))
        return
      }
      if (msg instanceof Uint8Array) {
        termWrite(msg)
        return
      }
      const event = msg as TerminalEvent
      switch (event.type) {
        case 'ready':
          setConnection({ phase: 'connected' })
          setWasEverConnected(true)
          requestAnimationFrame(() => {
            if (isStale()) return
            sendBackendResize(sizeRef.current.cols, sizeRef.current.rows, true)
            termFocus()
          })
          break
        case 'error':
          endSession(event.error)
          break
        case 'closed':
          endSession()
      }
    }

    try {
      // 重置残留内容：RIS + 清除回滚缓冲
      termWrite('\x1bc\x1b[3J')

      const { cols, rows } = sizeRef.current
      const output = new Channel<unknown>(receive)
      const session = containerId
        ? await commands.openContainerExecTerminal(
            envId,
            {
              container_id: containerId,
              user: execUser.trim() || null,
              shell,
              cols,
              rows,
            },
            output
          )
        : await commands.openTerminal(envId, cols, rows, output)
      if (isStale()) {
        void commands
          .closeTerminal(session)
          .catch((error) => console.error('Failed to close stale terminal session', { sessionId: session, error }))
        return
      }
      backendSessionIdRef.current = session
      clearBackendResizeSync()
      pending.forEach(receive)
      pending.length = 0
    } catch (e) {
      if (!isStale()) {
        releaseSessionResources()
        setConnection({ phase: 'error', terminalError: resolveAppError(e) })
      }
    } finally {
      if (!isStale()) connectInFlightRef.current = false
    }
  }, [
    clearBackendResizeSync,
    sizeRef,
    endSession,
    releaseSessionResources,
    envId,
    containerId,
    shell,
    execUser,
    sendBackendResize,
    termFocus,
    termWrite,
  ])

  useEffect(() => {
    if (connection.phase !== 'connected') return
    fitTerminal()
  }, [fitTerminal, connection.phase])

  return {
    xtermRef,
    fitAddonRef,
    terminalMountRef,
    handleTerminalData,
    handleTerminalResize,
    fitTerminal,
    cancelFit,
    ...connection,
    wasEverConnected,
    connect,
    endSession,
    termFocus,
    pasteClipboard,
  }
}
