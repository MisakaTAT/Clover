import { useCallback, useEffect, useRef, useState } from 'react'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal as XTerm } from '@xterm/xterm'
import { useTerminalResize } from '@/features/terminal/ui/use-terminal-resize'
import { commands, type AppError, type TerminalEvent } from '@/types/app-bindings'
import { Channel } from '@tauri-apps/api/core'
import { resolveAppError, type ResolvedAppError } from '@/shared/lib/errors'

const encoder = new TextEncoder()
function normalizeTerminalError(error: unknown): ResolvedAppError | null {
  const resolved = resolveAppError(error, '')
  const message = resolved.message.trim()
  const detail = resolved.detail?.trim()
  const action = resolved.action?.trim()
  if (!message && !detail && !action) return null
  return {
    ...resolved,
    message,
    detail: detail || null,
    action: action || null,
  }
}
type ConnectionPhase = 'disconnected' | 'connecting' | 'connected' | 'error'

export function useTerminalSession(envId: string, containerId: string | undefined, shell: string, execUser: string) {
  const xtermRef = useRef<XTerm | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const backendSessionIdRef = useRef<string | null>(null)
  const inputQueue = useRef(Promise.resolve())
  const terminalMountRef = useRef<HTMLDivElement | null>(null)
  const connectInFlightRef = useRef(false)
  const envEpochRef = useRef(0)
  const [phase, setPhase] = useState<ConnectionPhase>('disconnected')
  const [terminalError, setTerminalError] = useState<ResolvedAppError | null>(null)
  const [wasEverConnected, setWasEverConnected] = useState(false)
  const termWrite = useCallback((data: string | Uint8Array) => {
    xtermRef.current?.write(data)
  }, [])

  const termFocus = useCallback(() => {
    if (terminalMountRef.current?.getClientRects().length) xtermRef.current?.focus()
  }, [])

  const { sizeRef, fitTerminal, handleTerminalResize, clearBackendResizeSync, sendBackendResize, cancelFit } =
    useTerminalResize(xtermRef, fitAddonRef, backendSessionIdRef)
  const releaseSessionResources = useCallback(() => {
    envEpochRef.current++
    connectInFlightRef.current = false
    inputQueue.current = Promise.resolve()
    clearBackendResizeSync()
    const id = backendSessionIdRef.current
    backendSessionIdRef.current = null
    if (id) void commands.closeTerminal(id).catch(console.error)
  }, [clearBackendResizeSync])

  const endSession = useCallback(
    (error?: AppError) => {
      releaseSessionResources()
      setPhase(error ? 'error' : 'disconnected')
      setTerminalError(error ? resolveAppError(error) : null)
      setWasEverConnected(true)
    },
    [releaseSessionResources]
  )

  useEffect(() => {
    setPhase('disconnected')
    setTerminalError(null)
    setWasEverConnected(false)
    return releaseSessionResources
  }, [envId, containerId, releaseSessionResources])
  const handleTerminalData = useCallback((data: string) => {
    const id = backendSessionIdRef.current
    if (!id) return
    // Serialize writes so a large paste cannot overtake an earlier keystroke.
    inputQueue.current = inputQueue.current
      .then(async () => {
        if (backendSessionIdRef.current === id) await commands.writeTerminal(id, Array.from(encoder.encode(data)))
      })
      .catch(console.error)
  }, [])
  const connect = useCallback(async () => {
    if (connectInFlightRef.current || backendSessionIdRef.current) return

    connectInFlightRef.current = true
    setPhase('connecting')
    setTerminalError(null)

    const epochAtStart = envEpochRef.current
    const isStale = () => epochAtStart !== envEpochRef.current
    // The channel may deliver a message before the open command resolves.
    const pending: TerminalEvent[] = []
    const receive = (msg: TerminalEvent) => {
      if (isStale()) return
      if (!backendSessionIdRef.current) {
        pending.push(msg)
        return
      }
      switch (msg.type) {
        case 'data':
          termWrite(new Uint8Array(msg.bytes))
          break
        case 'ready':
          setPhase('connected')
          setWasEverConnected(true)
          requestAnimationFrame(() => {
            if (isStale()) return
            sendBackendResize(sizeRef.current.cols, sizeRef.current.rows, true)
            termFocus()
          })
          break
        case 'error':
          endSession(msg.error)
          break
        case 'closed':
          endSession()
      }
    }

    try {
      // 重置残留内容：RIS + 清除回滚缓冲
      termWrite('\x1bc\x1b[3J')

      const { cols, rows } = sizeRef.current
      const output = new Channel<TerminalEvent>(receive)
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
        void commands.closeTerminal(session).catch(console.error)
        return
      }
      backendSessionIdRef.current = session
      clearBackendResizeSync()
      pending.forEach(receive)
      pending.length = 0
    } catch (e) {
      if (!isStale()) {
        releaseSessionResources()
        const normalizedError = normalizeTerminalError(e)
        setPhase('error')
        setTerminalError(normalizedError)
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
    if (phase !== 'connected') return
    fitTerminal()
  }, [fitTerminal, phase])

  return {
    xtermRef,
    fitAddonRef,
    terminalMountRef,
    handleTerminalData,
    handleTerminalResize,
    fitTerminal,
    cancelFit,
    phase,
    terminalError,
    wasEverConnected,
    connect,
    endSession,
    termFocus,
  }
}
