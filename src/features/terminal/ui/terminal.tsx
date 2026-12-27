import { Expandable } from '@/shared/components/expandable'
import { LoadingState } from '@/shared/components/loading-state'
import { useEffect, useRef, useState } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useTranslation } from 'react-i18next'
import {
  ChevronDown,
  ClipboardPaste,
  Copy,
  Eraser,
  FileCode2,
  FileText,
  RotateCcw,
  Search,
  TextSelect,
  Unplug,
  ShieldAlert,
  Terminal as TerminalIcon,
} from 'lucide-react'
import { useTerminalSession, type ActiveTerminalPhase } from '@/features/terminal/ui/use-terminal-session'
import { useTerminalRenderer } from '@/features/terminal/ui/use-terminal-renderer'
import { TerminalSearch } from '@/features/terminal/ui/terminal-search'
import { useAppSettings } from '@/app/settings-store'
import { Button } from '@/shared/ui/button'
import { toast } from '@/shared/components/toast'
import { copyText } from '@/shared/lib/clipboard'
import { toastAppError } from '@/shared/lib/errors'
import { saveTextFile } from '@/shared/lib/file-dialogs'
import { formatHotkeyLabel, matchHotkey } from '@/shared/lib/hotkeys'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from '@/shared/ui/dropdown-menu'
import { Input } from '@/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { cn } from '@/shared/lib/utils'

export interface TerminalProps {
  envId: string
  containerId?: string
  onSessionChange?: (envId: string, phase?: ActiveTerminalPhase) => void
}

export default function Terminal({ envId, containerId, onSessionChange }: TerminalProps) {
  const { t } = useTranslation()

  const {
    settings: { hotkeys },
  } = useAppSettings()
  const [execUser, setExecUser] = useState('')
  const [execShellPreset, setExecShellPreset] = useState<'/bin/ash' | '/bin/bash' | '/bin/sh' | 'custom'>('/bin/sh')
  const [execCustomShell, setExecCustomShell] = useState('')
  const [menuSelection, setMenuSelection] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const shell = execShellPreset === 'custom' ? execCustomShell.trim() : execShellPreset

  const session = useTerminalSession(envId, containerId, shell, execUser)
  const { phase, wasEverConnected, connect, endSession, termFocus, terminalMountRef, xtermRef, pasteClipboard } =
    session
  const { terminalThemeBackground, searchAddonRef, serializeAddonRef } = useTerminalRenderer(session)
  useEffect(() => {
    if (!onSessionChange || (phase !== 'connecting' && phase !== 'connected')) return
    onSessionChange(envId, phase)
    return () => onSessionChange(envId)
  }, [envId, onSessionChange, phase])

  async function exportTerminal(format: 'txt' | 'html') {
    try {
      const addon = serializeAddonRef.current
      const content = format === 'txt' ? addon?.serialize() : addon?.serializeAsHTML()
      if (content && (await saveTextFile('terminal.' + format, content))) toast.success(t('ui.terminal.exportDone'))
    } catch (error) {
      toastAppError(error, t('ui.terminal.exportFailed'))
    }
  }

  function clearScreen() {
    setSearchOpen(false)
    xtermRef.current?.clearSelection()
    xtermRef.current?.clear()
  }

  function openSearch() {
    setMenuSelection(null)
    setSearchOpen(true)
    searchInputRef.current?.select()
  }
  function closeSearch() {
    setSearchOpen(false)
    termFocus()
  }
  function startSession() {
    setMenuSelection(null)
    setSearchOpen(false)
    void connect()
  }
  useEffect(() => {
    if (phase !== 'connected' || !hotkeys.openTerminalSearch) return
    const handler = (event: KeyboardEvent) => {
      if (!matchHotkey(event, hotkeys.openTerminalSearch)) return
      if (!terminalMountRef.current?.getClientRects().length) return

      const active = document.activeElement
      const tag = active?.tagName
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || (active as HTMLElement | null)?.isContentEditable
      if (isEditable && active !== searchInputRef.current && !terminalMountRef.current.contains(active)) return

      event.preventDefault()
      event.stopPropagation()
      openSearch()
    }

    // Capture the shortcut before xterm forwards Ctrl+F to the shell.
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [hotkeys.openTerminalSearch, phase, terminalMountRef])

  const terminalVisible = phase === 'connected'
  const isContainerExec = Boolean(containerId)

  return (
    <div
      className="relative h-full w-full overflow-hidden p-2 select-text"
      style={{ background: terminalThemeBackground }}
    >
      <ContextMenu.Root
        open={terminalVisible && menuSelection !== null}
        onOpenChange={(open) => setMenuSelection(open ? (xtermRef.current?.getSelection() ?? '') : null)}
      >
        <ContextMenu.Trigger
          ref={terminalMountRef}
          aria-haspopup="menu"
          className={cn('h-full w-full overflow-hidden', !terminalVisible && 'invisible')}
        />
        <DropdownMenuContent
          className="w-auto min-w-40"
          finalFocus={() => {
            if (searchOpen) return searchInputRef.current
            if (terminalVisible) termFocus()
            return false
          }}
        >
          <DropdownMenuItem
            disabled={!menuSelection}
            onClick={() => {
              if (menuSelection) void copyText(menuSelection, t('ui.terminal.copied'))
            }}
          >
            <Copy />
            {t('ui.common.copy')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={pasteClipboard}>
            <ClipboardPaste />
            {t('ui.terminal.paste')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => xtermRef.current?.selectAll()}>
            <TextSelect />
            {t('ui.terminal.selectAll')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={openSearch}>
            <Search />
            {t('ui.common.search')}
            {hotkeys.openTerminalSearch && (
              <DropdownMenuShortcut className="font-hotkey">
                {formatHotkeyLabel(hotkeys.openTerminalSearch)}
              </DropdownMenuShortcut>
            )}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={clearScreen}>
            <Eraser />
            {t('ui.terminal.clearScreen')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void exportTerminal('txt')}>
            <FileText />
            {t('ui.terminal.exportTxt')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void exportTerminal('html')}>
            <FileCode2 />
            {t('ui.terminal.exportHtml')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => endSession()}>
            <Unplug />
            {t('ui.workbench.disconnect')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </ContextMenu.Root>
      {searchOpen && terminalVisible && (
        <TerminalSearch searchInputRef={searchInputRef} searchAddonRef={searchAddonRef} close={closeSearch} />
      )}

      <div
        className={cn(
          'absolute inset-0 z-10 flex overflow-auto bg-card p-6 duration-200 motion-safe:transition-[opacity,translate]',
          terminalVisible ? 'pointer-events-none -translate-y-1 opacity-0' : 'translate-y-0 opacity-100'
        )}
      >
        <div className="motion-enter m-auto w-full max-w-lg space-y-5 text-center" key={phase}>
          {phase === 'disconnected' && (
            <form
              className="mx-auto max-w-sm space-y-5"
              onSubmit={(event) => {
                event.preventDefault()
                if (!isContainerExec || shell) startSession()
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
            <LoadingState label={t(isContainerExec ? 'ui.terminal.connectingExec' : 'ui.terminal.connectingRemote')} />
          )}

          {phase === 'error' && (
            <>
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="flex size-14 items-center justify-center rounded-xl bg-amber-500/10">
                  <ShieldAlert className="size-7 text-amber-500" />
                </div>
                <h2 className="text-lg font-semibold text-foreground">{session.terminalError.message}</h2>
                {session.terminalError.action ? (
                  <p className="text-sm text-muted-foreground">{session.terminalError.action}</p>
                ) : null}
              </div>

              {session.terminalError.detail ? <ErrorDetails detail={session.terminalError.detail} /> : null}

              <div className="flex items-center justify-center gap-3">
                <Button type="button" variant="outline" onClick={() => endSession()}>
                  {t('ui.common.back')}
                </Button>
                <Button type="button" onClick={startSession}>
                  <RotateCcw />
                  {t('ui.common.retry')}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function ErrorDetails({ detail }: { detail: string }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="flex w-full flex-col items-center">
      <button
        type="button"
        className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        {t('ui.common.details')}
        <ChevronDown className={cn('transition-transform duration-200', expanded && 'rotate-180')} />
      </button>
      <Expandable open={expanded} className="w-full">
        <p className="mt-3 max-h-36 w-full overflow-y-auto text-center text-xs leading-relaxed wrap-break-word whitespace-pre-wrap text-muted-foreground">
          {detail}
        </p>
      </Expandable>
    </div>
  )
}
