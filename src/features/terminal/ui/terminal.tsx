import { Expandable } from '@/shared/components/expandable'
import { LoadingState } from '@/shared/components/loading-state'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, RotateCcw, Search, Unplug, ShieldAlert, Terminal as TerminalIcon } from 'lucide-react'
import { useTerminalSession } from '@/features/terminal/ui/use-terminal-session'
import { useTerminalRenderer } from '@/features/terminal/ui/use-terminal-renderer'
import { TerminalSearch } from '@/features/terminal/ui/terminal-search'
import { useAppSettings } from '@/app/settings-store'
import { Button } from '@/shared/ui/button'
import { timeouts } from '@/shared/config/timeouts'
import { matchHotkey } from '@/shared/lib/hotkeys'
import { Input } from '@/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { cn } from '@/shared/lib/utils'

const TERMINAL_VIEW_PADDING_PX = 8

interface TerminalProps {
  envId: string
  containerId?: string
}

export default function Terminal({ envId, containerId }: TerminalProps) {
  const { t } = useTranslation()

  const {
    settings: { hotkeys },
  } = useAppSettings()
  const [errorDetailsExpanded, setErrorDetailsExpanded] = useState(false)
  const [overlayMounted, setOverlayMounted] = useState(true)
  const [execUser, setExecUser] = useState('')
  const [execShellPreset, setExecShellPreset] = useState<'/bin/ash' | '/bin/bash' | '/bin/sh' | 'custom'>('/bin/sh')
  const [execCustomShell, setExecCustomShell] = useState('')
  const [searchToolbarOpen, setSearchToolbarOpen] = useState(false)
  const shell = execShellPreset === 'custom' ? execCustomShell.trim() : execShellPreset

  const session = useTerminalSession(envId, containerId, shell, execUser)
  const { phase, terminalError, wasEverConnected, connect, endSession, termFocus, terminalMountRef } = session
  const { terminalThemeBackground, searchAddonRef, serializeAddonRef } = useTerminalRenderer(session)
  function closeSearch() {
    setSearchToolbarOpen(false)
    termFocus()
  }
  useEffect(() => {
    if (phase === 'error') setErrorDetailsExpanded(false)
  }, [phase, terminalError])

  useEffect(() => {
    if (phase !== 'connected') {
      setSearchToolbarOpen(false)
      setOverlayMounted(true)
      return
    }
    const timer = window.setTimeout(() => setOverlayMounted(false), timeouts.terminal.overlayFadeOutMs)
    return () => window.clearTimeout(timer)
  }, [phase])
  useEffect(() => {
    if (phase !== 'connected') return
    const handler = (event: KeyboardEvent) => {
      if (!terminalMountRef.current?.getClientRects().length) return
      if (!matchHotkey(event, hotkeys.openTerminalSearch)) return

      const active = document.activeElement
      const tag = active?.tagName
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || (active as HTMLElement | null)?.isContentEditable
      const isTerminalInput =
        active instanceof HTMLElement &&
        (active.classList.contains('xterm-helper-textarea') || Boolean(active.closest('.xterm')))
      if (isEditable && active?.getAttribute('name') !== 'terminal-search' && !isTerminalInput) return

      event.preventDefault()
      setSearchToolbarOpen(true)
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [hotkeys.openTerminalSearch, phase, terminalMountRef])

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
          <div className="flex min-w-0 flex-1 items-baseline gap-3 font-mono text-xs">
            <span className="truncate" title={shell}>
              {shell}
            </span>
            {execUser.trim() && (
              <span className="truncate text-muted-foreground" title={execUser.trim()}>
                {execUser.trim()}
              </span>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('ui.common.search')}
            aria-label={t('ui.common.search')}
            aria-pressed={searchToolbarOpen}
            onClick={() => (searchToolbarOpen ? closeSearch() : setSearchToolbarOpen(true))}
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
          {searchToolbarOpen && terminalVisible && (
            <TerminalSearch searchAddonRef={searchAddonRef} serializeAddonRef={serializeAddonRef} close={closeSearch} />
          )}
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
                  <Button type="button" variant="outline" onClick={() => endSession()}>
                    {t('ui.common.back')}
                  </Button>
                  <Button type="button" onClick={connect}>
                    <RotateCcw />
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
