import { useEffect, useRef, useState } from 'react'
import type { useTerminalSession } from '@/features/terminal/ui/use-terminal-session'
import { openExternalUrl } from '@/shared/lib/errors'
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
import { useXtermTheme } from '@/themes/xtermjs'
import {
  BUNDLED_GEIST_MONO,
  BUNDLED_TERMINAL_FONT,
  ensureSourceCodePro,
  terminalFontFamily,
} from '@/themes/xtermjs/fonts'

const TERMINAL_SURFACE_BG = '#1e1e1e'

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
        fontFamily: primaryFont,
        fallbackFont,
        fontSize,
        cursorStyle,
        cursorBlink,
        lineHeight,
      },
    },
  } = useAppSettings()
  const requestedFontFamily = terminalFontFamily(primaryFont, fallbackFont)
  const bundledFaces = [BUNDLED_GEIST_MONO, BUNDLED_TERMINAL_FONT].filter((name) =>
    requestedFontFamily.includes(`"${name}"`)
  )
  const bundledFaceList = bundledFaces.join('\0')
  const fontKey = `${fontSize}:${bundledFaceList}`
  const [loadedFontKey, setLoadedFontKey] = useState<string | null>(null)
  // FontFaceSet.check may succeed before the lazy stylesheet registers its faces.
  const bundledReady = loadedFontKey === fontKey
  // xterm caches the width of W. Apply the font stack once referenced bundled faces can be measured.
  useEffect(() => {
    if (bundledReady) return
    let active = true
    const faces = bundledFaceList.split('\0').filter(Boolean)
    const load = async () => {
      if (faces.includes(BUNDLED_TERMINAL_FONT)) await ensureSourceCodePro()
      if (!active) return
      if (document.fonts)
        await Promise.allSettled(faces.map((name) => document.fonts.load(`${fontSize}px "${name}"`, 'W')))
      if (active) setLoadedFontKey(fontKey)
    }
    void load()
    return () => {
      active = false
    }
  }, [bundledReady, bundledFaceList, fontKey, fontSize])
  const fontFamily = bundledReady ? requestedFontFamily : 'monospace'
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
      void openExternalUrl(uri)
    })
    terminal.loadAddon(webLinksAddon)
    const dataDisposable = terminal.onData(handleTerminalData)
    const resizeDisposable = terminal.onResize(handleTerminalResize)

    xtermRef.current = terminal
    fitAddonRef.current = fitAddon

    const ro = new ResizeObserver(fitTerminal)
    ro.observe(mount)

    return () => {
      ro.disconnect()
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
  const theme = useXtermTheme(terminalThemeName)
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
    if (!terminal || terminalFrontend !== 'xterm-webgl') return

    let webglAddon: WebglAddon | undefined
    try {
      webglAddon = new WebglAddon()
      terminal.loadAddon(webglAddon)
    } catch (error) {
      // xterm registers the addon before activate() can fail.
      webglAddon?.dispose()
      console.warn('WebGL unavailable, using the DOM renderer', error)
      return
    }

    const listener = webglAddon.onContextLoss(release)
    function release() {
      if (!webglAddon) return
      listener.dispose()
      // On unmount terminal.dispose() already released all loaded addons.
      if (xtermRef.current === terminal) webglAddon.dispose()
      webglAddon = undefined
    }
    return release
  }, [xtermRef, terminalFrontend])

  return { terminalThemeBackground: theme.background ?? TERMINAL_SURFACE_BG, searchAddonRef, serializeAddonRef }
}
