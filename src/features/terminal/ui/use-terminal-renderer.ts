import { useEffect, useRef } from 'react'
import type { useTerminalSession } from '@/features/terminal/ui/use-terminal-session'
import { openUrl } from '@tauri-apps/plugin-opener'
import { CanvasAddon } from '@xterm/addon-canvas'
import { FitAddon } from '@xterm/addon-fit'
import { ImageAddon } from '@xterm/addon-image'
import { LigaturesAddon } from '@xterm/addon-ligatures'
import { SearchAddon } from '@xterm/addon-search'
import { SerializeAddon } from '@xterm/addon-serialize'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal as XTerm } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useAppSettings } from '@/app/settings-store'
import { XTERM_THEME_MAP } from '@/themes/xtermjs'

const TERMINAL_SURFACE_BG = '#1e1e1e'

function attachRendererAddon(terminal: XTerm, frontend: 'xterm-canvas' | 'xterm-webgl') {
  if (frontend === 'xterm-webgl') {
    try {
      const webglAddon = new WebglAddon()
      terminal.loadAddon(webglAddon)
      return webglAddon
    } catch {
      // Fall back to canvas when WebGL is unavailable.
    }
  }

  try {
    const canvasAddon = new CanvasAddon()
    terminal.loadAddon(canvasAddon)
    return canvasAddon
  } catch {
    return null
  }
}

export function useTerminalRenderer({
  xtermRef,
  fitAddonRef,
  terminalMountRef,
  handleTerminalData,
  handleTerminalResize,
  fitTerminal,
  cancelFit,
}: ReturnType<typeof useTerminalSession>) {
  const {
    settings: {
      terminal: {
        frontend: terminalFrontend,
        theme: terminalThemeName,
        scrollback,
        ligatures,
        fontFamily,
        fontSize,
        cursorStyle,
        cursorBlink,
        lineHeight,
      },
    },
  } = useAppSettings()
  const searchAddonRef = useRef<SearchAddon | null>(null)
  const serializeAddonRef = useRef<SerializeAddon | null>(null)
  useEffect(() => {
    const mount = terminalMountRef.current
    if (!mount) return
    // Unicode11 uses the proposed API even with font ligatures disabled.
    const terminal = new XTerm({ allowProposedApi: true })
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.open(mount)
    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    terminal.loadAddon(new ImageAddon())
    const searchAddon = new SearchAddon()
    terminal.loadAddon(searchAddon)
    searchAddonRef.current = searchAddon
    const serializeAddon = new SerializeAddon()
    terminal.loadAddon(serializeAddon)
    serializeAddonRef.current = serializeAddon
    const webLinksAddon = new WebLinksAddon((event, uri) => {
      event.preventDefault()
      void openUrl(uri).catch(() => {})
    })
    terminal.loadAddon(webLinksAddon)
    const dataDisposable = terminal.onData(handleTerminalData)
    const resizeDisposable = terminal.onResize(handleTerminalResize)

    xtermRef.current = terminal
    fitAddonRef.current = fitAddon

    const handleWindowResize = () => fitTerminal()
    const ro = new ResizeObserver(() => fitTerminal())
    ro.observe(mount)
    window.addEventListener('resize', handleWindowResize)

    return () => {
      ro.disconnect()
      window.removeEventListener('resize', handleWindowResize)
      cancelFit()
      xtermRef.current = null
      fitAddonRef.current = null
      searchAddonRef.current = null
      serializeAddonRef.current = null
      dataDisposable.dispose()
      resizeDisposable.dispose()
      terminal.dispose()
    }
  }, [xtermRef, fitAddonRef, terminalMountRef, cancelFit, fitTerminal, handleTerminalData, handleTerminalResize])

  // Reuse the buffer, selection and search listener when changing appearance.
  const theme = XTERM_THEME_MAP[terminalThemeName] ?? XTERM_THEME_MAP.Dracula
  useEffect(() => {
    const terminal = xtermRef.current
    if (!terminal) return
    terminal.options = {
      cursorBlink,
      cursorStyle,
      fontFamily,
      fontSize,
      lineHeight: 1 + lineHeight,
      scrollback,
      theme: { ...theme, cursorAccent: theme.background },
    }
    fitTerminal()
  }, [xtermRef, cursorBlink, cursorStyle, fontFamily, fontSize, lineHeight, scrollback, theme, fitTerminal])

  useEffect(() => {
    const terminal = xtermRef.current
    if (!terminal || !ligatures) return
    const addon = new LigaturesAddon()
    terminal.loadAddon(addon)
    return () => addon.dispose()
  }, [xtermRef, ligatures, fontFamily])

  useEffect(() => {
    const terminal = xtermRef.current
    if (!terminal) return
    const addon = attachRendererAddon(terminal, terminalFrontend)
    return () => addon?.dispose()
  }, [xtermRef, terminalFrontend])

  return { terminalThemeBackground: theme.background ?? TERMINAL_SURFACE_BG, searchAddonRef, serializeAddonRef }
}
