import { useCallback, useRef, type RefObject } from 'react'
import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import { commands } from '@/types/app-bindings'
import { timeouts } from '@/shared/config/timeouts'

export function useTerminalResize(
  xtermRef: RefObject<Terminal | null>,
  fitAddonRef: RefObject<FitAddon | null>,
  backendSessionIdRef: RefObject<string | null>
) {
  const fitFrameRef = useRef<number | null>(null)
  const sizeRef = useRef({ cols: 80, rows: 24 })
  const backendSentSizeRef = useRef<{ cols: number; rows: number } | null>(null)
  const pendingBackendSizeRef = useRef<{ cols: number; rows: number } | null>(null)
  const backendResizeTimerRef = useRef<number | null>(null)
  const clearBackendResizeSync = useCallback(() => {
    if (backendResizeTimerRef.current !== null) {
      window.clearTimeout(backendResizeTimerRef.current)
      backendResizeTimerRef.current = null
    }
    pendingBackendSizeRef.current = null
    backendSentSizeRef.current = null
  }, [])

  const updateFrontendTerminalSize = useCallback((cols: number, rows: number) => {
    if (cols <= 0 || rows <= 0) return
    sizeRef.current = { cols, rows }
  }, [])

  const flushBackendResize = useCallback(
    (force = false) => {
      const id = backendSessionIdRef.current
      const nextSize = pendingBackendSizeRef.current
      if (!nextSize || !id) return

      const lastSent = backendSentSizeRef.current
      const changed = !lastSent || lastSent.cols !== nextSize.cols || lastSent.rows !== nextSize.rows
      if (!force && !changed) return

      void commands.resizeTerminal(id, nextSize.cols, nextSize.rows).catch(console.error)
      backendSentSizeRef.current = nextSize
    },
    [backendSessionIdRef]
  )

  const sendBackendResize = useCallback(
    (cols: number, rows: number, force = false) => {
      if (cols <= 0 || rows <= 0) return

      pendingBackendSizeRef.current = { cols, rows }
      if (backendResizeTimerRef.current !== null) {
        window.clearTimeout(backendResizeTimerRef.current)
        backendResizeTimerRef.current = null
      }

      if (force) {
        flushBackendResize(true)
        return
      }

      backendResizeTimerRef.current = window.setTimeout(() => {
        backendResizeTimerRef.current = null
        flushBackendResize(false)
      }, timeouts.terminal.backendResizeThrottleMs)
    },
    [flushBackendResize]
  )

  const fitTerminalNow = useCallback(() => {
    const terminal = xtermRef.current
    const fitAddon = fitAddonRef.current
    if (!terminal?.element?.getClientRects().length || !fitAddon) return

    fitAddon.fit()
    updateFrontendTerminalSize(terminal.cols, terminal.rows)
    sendBackendResize(terminal.cols, terminal.rows)
  }, [xtermRef, fitAddonRef, sendBackendResize, updateFrontendTerminalSize])

  const fitTerminal = useCallback(() => {
    if (fitFrameRef.current !== null) window.cancelAnimationFrame(fitFrameRef.current)
    fitFrameRef.current = window.requestAnimationFrame(() => {
      fitFrameRef.current = null
      fitTerminalNow()
    })
  }, [fitTerminalNow])

  const handleTerminalResize = useCallback(
    ({ cols, rows }: { cols: number; rows: number }) => {
      updateFrontendTerminalSize(cols, rows)
      sendBackendResize(cols, rows)
    },
    [sendBackendResize, updateFrontendTerminalSize]
  )

  const cancelFit = useCallback(() => {
    if (fitFrameRef.current !== null) window.cancelAnimationFrame(fitFrameRef.current)
    fitFrameRef.current = null
  }, [])
  return { sizeRef, fitTerminal, handleTerminalResize, clearBackendResizeSync, sendBackendResize, cancelFit }
}
