import { Expandable } from '@/shared/components/expandable'
import { LoadingState } from '@/shared/components/loading-state'
import { useTerminalResize } from '@/features/terminal/ui/use-terminal-resize'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { saveTextFile } from '@/shared/lib/file-dialogs'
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
import {
  ChevronDown,
  Download,
  RefreshCw,
  Search,
  Unplug,
  ShieldAlert,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react'
import { useAppSettings } from '@/app/settings-store'
import { SearchInput } from '@/shared/components/search-input'
import { XTERM_THEME_MAP } from '@/themes/xtermjs'
import { commands, type AppError, type TerminalEvent } from '@/types/app-bindings'
import { Channel } from '@tauri-apps/api/core'
import { Button } from '@/shared/ui/button'
import { timeouts } from '@/shared/config/timeouts'
import { resolveAppError, type ResolvedAppError } from '@/shared/lib/errors'
import { matchHotkey } from '@/shared/lib/hotkeys'
import { Input } from '@/shared/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { cn } from '@/shared/lib/utils'

const encoder = new TextEncoder()
const TERMINAL_VIEW_PADDING_PX = 8
const TERMINAL_SURFACE_BG = '#1e1e1e'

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

function attachRendererAddon(terminal: XTerm, frontend: 'xterm-canvas' | 'xterm-webgl') {
  if (frontend === 'xterm-webgl') {
    try {
      const webglAddon = new WebglAddon()
      terminal.loadAddon(webglAddon)
      return webglAddon
    } catch {
      try {
        const canvasAddon = new CanvasAddon()
        terminal.loadAddon(canvasAddon)
        return canvasAddon
      } catch {
        return null
      }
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

interface TerminalProps {
  envId: string
  containerId?: string
}

type ConnectionPhase = 'disconnected' | 'connecting' | 'connected' | 'error'

export default function Terminal({ envId, containerId }: TerminalProps) {
  const { t } = useTranslation()
  const {
    settings: {
      hotkeys,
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
  const xtermRef = useRef<XTerm | null>(null)
  const fitAddonRef = useRef<FitAddon | null>(null)
  const searchAddonRef = useRef<SearchAddon | null>(null)
  const serializeAddonRef = useRef<SerializeAddon | null>(null)
  const backendSessionIdRef = useRef<string | null>(null)
  const inputQueue = useRef(Promise.resolve())
  const overlayFadeTimerRef = useRef<number | null>(null)
  const terminalMountRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const envIdLiveRef = useRef(envId)
  const containerIdLiveRef = useRef<string | undefined>(containerId)
  const connectInFlightRef = useRef(false)
  const mountAliveRef = useRef(true)
  const envEpochRef = useRef(0)
  const [phase, setPhase] = useState<ConnectionPhase>('disconnected')
  const [terminalError, setTerminalError] = useState<ResolvedAppError | null>(null)
  const [wasEverConnected, setWasEverConnected] = useState(false)
  const [errorDetailsExpanded, setErrorDetailsExpanded] = useState(false)
  const [overlayMounted, setOverlayMounted] = useState(true)
  const [execUser, setExecUser] = useState('')
  const [execShellPreset, setExecShellPreset] = useState<'/bin/ash' | '/bin/bash' | '/bin/sh' | 'custom'>('/bin/sh')
  const [execCustomShell, setExecCustomShell] = useState('')
  const [searchToolbarOpen, setSearchToolbarOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResultIndex, setSearchResultIndex] = useState(0)
  const [searchResultCount, setSearchResultCount] = useState(0)
  const [toolStatus, setToolStatus] = useState('')

  envIdLiveRef.current = envId
  containerIdLiveRef.current = containerId

  useEffect(() => {
    if (phase === 'error') setErrorDetailsExpanded(false)
  }, [phase, terminalError])

  useEffect(() => {
    if (!toolStatus) return
    const timer = window.setTimeout(() => setToolStatus(''), 1800)
    return () => window.clearTimeout(timer)
  }, [toolStatus])

  useEffect(() => {
    if (!searchToolbarOpen) return
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [searchToolbarOpen])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (phase !== 'connected') return
      if (!terminalMountRef.current?.getClientRects().length) return
      if (!matchHotkey(event, hotkeys.openTerminalSearch)) return

      const active = document.activeElement
      const tag = active?.tagName
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || (active as HTMLElement | null)?.isContentEditable
      const isTerminalInput =
        active instanceof HTMLElement &&
        (active.classList.contains('xterm-helper-textarea') || Boolean(active.closest('.xterm')))
      if (isEditable && active !== searchInputRef.current && !isTerminalInput) return

      event.preventDefault()
      setSearchToolbarOpen(true)
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [hotkeys.openTerminalSearch, phase])

  const termWrite = useCallback((data: string | Uint8Array) => {
    xtermRef.current?.write(data)
  }, [])

  const termFocus = useCallback(() => {
    if (terminalMountRef.current?.getClientRects().length) xtermRef.current?.focus()
  }, [])

  const runSearch = useCallback((term: string, direction: 'next' | 'previous' = 'next') => {
    const addon = searchAddonRef.current
    if (!addon) return false
    if (!term.trim()) {
      addon.clearDecorations()
      setSearchResultIndex(0)
      setSearchResultCount(0)
      return false
    }
    return direction === 'previous'
      ? addon.findPrevious(term, {
          decorations: {
            matchBackground: '#3b82f633',
            matchOverviewRuler: '#3b82f6',
            activeMatchBackground: '#f59e0b55',
            activeMatchColorOverviewRuler: '#f59e0b',
          },
        })
      : addon.findNext(term, {
          decorations: {
            matchBackground: '#3b82f633',
            matchOverviewRuler: '#3b82f6',
            activeMatchBackground: '#f59e0b55',
            activeMatchColorOverviewRuler: '#f59e0b',
          },
        })
  }, [])

  const downloadExport = useCallback(
    async (content: string, filename: string) => {
      try {
        if (!(await saveTextFile(filename, content))) return
        setToolStatus(t('ui.terminal.exportDone'))
      } catch {
        setToolStatus(t('ui.terminal.exportFailed'))
      }
    },
    [t]
  )

  useEffect(() => {
    envEpochRef.current += 1
    setPhase('disconnected')
    setTerminalError(null)
    setWasEverConnected(false)
    setOverlayMounted(true)
    setSearchToolbarOpen(false)
    setSearchQuery('')
    setSearchResultIndex(0)
    setSearchResultCount(0)
    setToolStatus('')
  }, [envId, containerId])

  useEffect(() => {
    if (overlayFadeTimerRef.current !== null) {
      window.clearTimeout(overlayFadeTimerRef.current)
      overlayFadeTimerRef.current = null
    }
    if (phase === 'connected') {
      overlayFadeTimerRef.current = window.setTimeout(() => {
        setOverlayMounted(false)
        overlayFadeTimerRef.current = null
      }, timeouts.terminal.overlayFadeOutMs)
      return
    }
    setOverlayMounted(true)
  }, [phase])

  const { sizeRef, fitTerminal, handleTerminalResize, clearBackendResizeSync, sendBackendResize, cancelFit } =
    useTerminalResize(xtermRef, fitAddonRef, backendSessionIdRef)
  const releaseSessionResources = useCallback(() => {
    envEpochRef.current++
    connectInFlightRef.current = false
    clearBackendResizeSync()
    const id = backendSessionIdRef.current
    backendSessionIdRef.current = null
    if (id) void commands.closeTerminal(id).catch(console.error)
  }, [clearBackendResizeSync])

  const clearSearch = useCallback(() => {
    setSearchQuery('')
    searchAddonRef.current?.clearDecorations()
    setSearchResultIndex(0)
    setSearchResultCount(0)
  }, [])

  const endSession = useCallback(
    (error?: AppError) => {
      releaseSessionResources()
      clearSearch()
      setSearchToolbarOpen(false)
      setPhase(error ? 'error' : 'disconnected')
      setTerminalError(error ? resolveAppError(error) : null)
      setWasEverConnected(true)
    },
    [releaseSessionResources, clearSearch]
  )

  useEffect(() => {
    mountAliveRef.current = true
    return () => {
      mountAliveRef.current = false
      if (overlayFadeTimerRef.current !== null) {
        window.clearTimeout(overlayFadeTimerRef.current)
        overlayFadeTimerRef.current = null
      }
      releaseSessionResources()
    }
  }, [releaseSessionResources, envId, containerId])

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

  const shell = execShellPreset === 'custom' ? execCustomShell.trim() : execShellPreset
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
      if (isStale() || !mountAliveRef.current) return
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
      const targetContainerId = containerIdLiveRef.current
      const output = new Channel<TerminalEvent>(receive)
      const session = targetContainerId
        ? await commands.openContainerExecTerminal(
            envIdLiveRef.current,
            {
              container_id: targetContainerId,
              user: execUser.trim() || null,
              shell,
              cols,
              rows,
            },
            output
          )
        : await commands.openTerminal(envIdLiveRef.current, cols, rows, output)
      if (isStale() || !mountAliveRef.current) {
        void commands.closeTerminal(session).catch(console.error)
        return
      }
      backendSessionIdRef.current = session
      clearBackendResizeSync()
      pending.forEach(receive)
    } catch (e) {
      if (mountAliveRef.current && !isStale()) {
        const normalizedError = normalizeTerminalError(e)
        setPhase('error')
        setTerminalError(normalizedError)
      }
    } finally {
      if (!isStale()) connectInFlightRef.current = false
    }
  }, [clearBackendResizeSync, sizeRef, endSession, shell, execUser, sendBackendResize, termFocus, termWrite])

  useEffect(() => {
    const mount = terminalMountRef.current
    if (!mount) return
    const terminalTheme = XTERM_THEME_MAP[terminalThemeName] ?? XTERM_THEME_MAP.Dracula

    const terminal = new XTerm({
      allowProposedApi: ligatures,
      cursorBlink,
      cursorStyle,
      fontFamily,
      fontSize,
      lineHeight: 1 + lineHeight,
      scrollback,
      theme: {
        ...terminalTheme,
        cursorAccent: terminalTheme.background,
      },
    })
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.open(mount)
    const unicode11Addon = new Unicode11Addon()
    terminal.loadAddon(unicode11Addon)
    terminal.unicode.activeVersion = '11'
    const imageAddon = new ImageAddon()
    terminal.loadAddon(imageAddon)
    const ligaturesAddon = ligatures ? new LigaturesAddon() : null
    if (ligaturesAddon) terminal.loadAddon(ligaturesAddon)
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
    const rendererAddon = attachRendererAddon(terminal, terminalFrontend)
    const dataDisposable = terminal.onData(handleTerminalData)
    const resizeDisposable = terminal.onResize(handleTerminalResize)
    const searchResultsDisposable = searchAddon.onDidChangeResults(({ resultIndex, resultCount }) => {
      setSearchResultIndex(resultCount > 0 ? resultIndex + 1 : 0)
      setSearchResultCount(resultCount)
    })

    xtermRef.current = terminal
    fitAddonRef.current = fitAddon
    fitTerminal()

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
      searchResultsDisposable.dispose()
      rendererAddon?.dispose()
      webLinksAddon.dispose()
      serializeAddon.dispose()
      searchAddon.dispose()
      ligaturesAddon?.dispose()
      imageAddon.dispose()
      unicode11Addon.dispose()
      terminal.dispose()
    }
  }, [
    cursorBlink,
    cursorStyle,
    cancelFit,
    fitTerminal,
    fontFamily,
    fontSize,
    handleTerminalData,
    ligatures,
    lineHeight,
    scrollback,
    handleTerminalResize,
    terminalThemeName,
    terminalFrontend,
  ])

  useEffect(() => {
    if (phase !== 'connected') return
    fitTerminal()
  }, [fitTerminal, phase])

  const terminalThemeBackground =
    (XTERM_THEME_MAP[terminalThemeName] ?? XTERM_THEME_MAP.Dracula).background ?? TERMINAL_SURFACE_BG
  const overlayVisible = phase !== 'connected'
  const terminalVisible = phase === 'connected'
  const isContainerExec = Boolean(containerId)

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden select-text"
      style={{
        background: terminalVisible ? terminalThemeBackground : undefined,
      }}
    >
      {isContainerExec && terminalVisible && (
        <div className="flex shrink-0 items-center gap-2 border-b bg-card px-3 py-1.5">
          <TerminalIcon className="size-4 text-muted-foreground" />
          <span className="flex-1 truncate font-mono text-xs">
            {execUser.trim() && execUser.trim() + ' · '}
            {shell}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('ui.common.search')}
            aria-label={t('ui.common.search')}
            aria-pressed={searchToolbarOpen}
            onClick={() => {
              if (searchToolbarOpen) {
                clearSearch()
                termFocus()
              }
              setSearchToolbarOpen(!searchToolbarOpen)
            }}
          >
            <Search />
          </Button>
          <Button variant="outline" size="sm" onClick={() => endSession()}>
            <Unplug />
            {t('ui.workbench.disconnect')}
          </Button>
        </div>
      )}
      <div
        className="relative min-h-0 flex-1"
        style={{
          background: terminalThemeBackground,
          padding: TERMINAL_VIEW_PADDING_PX,
          visibility: terminalVisible ? 'visible' : 'hidden',
        }}
      >
        <div className="pointer-events-none absolute top-2 right-2 left-2 z-10 flex justify-end">
          {searchToolbarOpen ? (
            <div className="motion-enter pointer-events-auto flex items-center gap-1.5 rounded-lg border border-border/70 bg-background/85 px-1.5 py-1 backdrop-blur-sm">
              <div className="flex items-center gap-1.5">
                <SearchInput
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(nextQuery) => {
                    if (!nextQuery) {
                      clearSearch()
                      return
                    }
                    setSearchQuery(nextQuery)
                    runSearch(nextQuery)
                  }}
                  clearable
                  placeholder={t('ui.terminal.searchPlaceholder')}
                  className="w-48"
                  inputClassName="h-7 rounded-md border-border bg-card/80 py-0 text-sm"
                  clearButtonClassName="inset-y-auto top-1/2 right-0.5 size-6 -translate-y-1/2 rounded-md"
                  name="terminal-search"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      runSearch(searchQuery, event.shiftKey ? 'previous' : 'next')
                    }
                    if (event.key === 'Escape') {
                      termFocus()
                      clearSearch()
                      setSearchToolbarOpen(false)
                    }
                  }}
                />
                <span className="min-w-10 text-center text-[11px] text-muted-foreground">
                  {searchResultCount > 0 ? `${searchResultIndex}/${searchResultCount}` : '0/0'}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  className="size-7"
                  onClick={() => runSearch(searchQuery, 'previous')}
                >
                  <ChevronDown className="rotate-180" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  className="size-7"
                  onClick={() => runSearch(searchQuery, 'next')}
                >
                  <ChevronDown />
                </Button>
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button type="button" variant="outline" size="icon-xs" className="size-7" />}
                >
                  <Download />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-40">
                  <DropdownMenuItem
                    onClick={() => {
                      const content = serializeAddonRef.current?.serialize()
                      if (!content) return
                      downloadExport(content, 'terminal.txt')
                    }}
                  >
                    {t('ui.terminal.exportTxt')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      const content = serializeAddonRef.current?.serializeAsHTML()
                      if (!content) return
                      downloadExport(content, 'terminal.html')
                    }}
                  >
                    {t('ui.terminal.exportHtml')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                className="size-7"
                onClick={() => {
                  clearSearch()
                  setSearchToolbarOpen(false)
                  termFocus()
                }}
              >
                <X />
              </Button>

              {toolStatus ? <span className="text-xs text-muted-foreground">{toolStatus}</span> : null}
            </div>
          ) : null}
        </div>
        <div ref={terminalMountRef} className="h-full w-full overflow-hidden" />
      </div>

      {overlayMounted && (
        <div
          className={cn(
            'absolute inset-0 z-10 flex overflow-auto bg-card p-6 duration-200 motion-safe:transition-[opacity,translate]',
            overlayVisible ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-1 opacity-0'
          )}
        >
          <div className="motion-enter m-auto w-full max-w-lg space-y-5 text-center" key={phase}>
            {phase === 'disconnected' && (
              <form
                className="mx-auto max-w-sm space-y-5"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!isContainerExec || shell) void connect()
                }}
              >
                <div className="flex flex-col items-center gap-3 text-center">
                  <div className="flex size-14 items-center justify-center rounded-xl bg-primary/10">
                    <TerminalIcon className="size-7 text-primary" />
                  </div>
                  <h2 className="text-lg font-semibold text-foreground">
                    {wasEverConnected
                      ? t('ui.terminal.disconnectedTitle')
                      : isContainerExec
                        ? t('ui.containers.terminal')
                        : t('ui.terminal.notConnectedTitle')}
                  </h2>
                  {(!isContainerExec || wasEverConnected) && (
                    <p className="text-sm text-muted-foreground">
                      {t(wasEverConnected ? 'ui.terminal.endedBody' : 'ui.terminal.remoteBody')}
                    </p>
                  )}
                </div>
                {isContainerExec && (
                  <div className="text-left">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <p className="text-xs text-muted-foreground">{t('ui.terminal.execUser')}</p>
                        <Input
                          aria-label={t('ui.terminal.execUser')}
                          value={execUser}
                          onChange={(e) => setExecUser(e.target.value)}
                          placeholder={t('ui.terminal.execUserPlaceholder')}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-xs text-muted-foreground">Shell</p>
                        <Select
                          value={execShellPreset}
                          onValueChange={(v) => setExecShellPreset(v as typeof execShellPreset)}
                        >
                          <SelectTrigger aria-label="Shell" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="/bin/ash">/bin/ash</SelectItem>
                            <SelectItem value="/bin/bash">/bin/bash</SelectItem>
                            <SelectItem value="/bin/sh">/bin/sh</SelectItem>
                            <SelectItem value="custom">{t('ui.common.custom')}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {execShellPreset === 'custom' ? (
                      <div className="mt-3 space-y-1.5">
                        <p className="text-xs text-muted-foreground">{t('ui.terminal.customShell')}</p>
                        <Input
                          aria-label={t('ui.terminal.customShell')}
                          value={execCustomShell}
                          onChange={(e) => setExecCustomShell(e.target.value)}
                          placeholder={t('ui.terminal.customShellPlaceholder')}
                        />
                      </div>
                    ) : null}
                  </div>
                )}
                <div className="flex items-center justify-center gap-3">
                  <Button
                    type="submit"
                    className={isContainerExec ? 'w-full' : undefined}
                    disabled={isContainerExec && !shell}
                  >
                    <TerminalIcon />
                    {wasEverConnected ? t('ui.terminal.reconnect') : t('ui.terminal.connect')}
                  </Button>
                </div>
              </form>
            )}

            {phase === 'connecting' && (
              <LoadingState
                label={t(isContainerExec ? 'ui.terminal.connectingExec' : 'ui.terminal.connectingRemote')}
              />
            )}

            {phase === 'error' && (
              <>
                <div className="flex flex-col items-center gap-3 text-center">
                  <div className="flex size-14 items-center justify-center rounded-xl bg-amber-500/10">
                    <ShieldAlert className="size-7 text-amber-500" />
                  </div>
                  {terminalError?.message ? (
                    <h2 className="text-lg font-semibold text-foreground">{terminalError.message}</h2>
                  ) : null}
                  {terminalError?.action ? (
                    <p className="text-sm text-muted-foreground">{terminalError.action}</p>
                  ) : null}
                </div>

                {terminalError?.detail ? (
                  <div className="flex w-full flex-col items-center">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                      onClick={() => setErrorDetailsExpanded((v) => !v)}
                      aria-expanded={errorDetailsExpanded}
                    >
                      {t('ui.common.details')}
                      <ChevronDown
                        className={cn('transition-transform duration-200', errorDetailsExpanded && 'rotate-180')}
                      />
                    </button>
                    <Expandable open={errorDetailsExpanded} className="w-full">
                      <pre className="mt-3 max-h-36 w-full overflow-y-auto text-center text-[12px] leading-relaxed wrap-break-word whitespace-pre-wrap text-muted-foreground">
                        {terminalError.detail}
                      </pre>
                    </Expandable>
                  </div>
                ) : null}

                <div className="flex items-center justify-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setPhase('disconnected')
                      setTerminalError(null)
                    }}
                  >
                    {t('ui.common.back')}
                  </Button>
                  <Button type="button" onClick={connect}>
                    <RefreshCw />
                    {t('ui.common.retry')}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
