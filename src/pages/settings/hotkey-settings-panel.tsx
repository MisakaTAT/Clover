import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppSettings } from '@/app/settings-store'
import { SettingsActionRow, SettingsGroup, SettingsResetCard } from '@/pages/settings/settings-panel-shell'
import { toast } from '@/shared/components/toast'
import {
  findHotkeyConflict,
  formatHotkeyLabel,
  HOTKEY_ACTIONS,
  hotkeyFromKeyboardEvent,
  setHotkeyCapturing,
  type HotkeyAction,
} from '@/shared/lib/hotkeys'
import { Command, Save, Search, Terminal } from 'lucide-react'
import { Kbd, KbdGroup } from '@/shared/ui/kbd'
import { Button } from '@/shared/ui/button'

const actions = {
  commandPalette: {
    icon: Command,
    title: 'ui.settings.hotkeys.commandPalette.title',
    description: 'ui.settings.hotkeys.commandPalette.description',
  },
  openTerminalSearch: {
    icon: Terminal,
    title: 'ui.settings.hotkeys.terminalSearch.title',
    description: 'ui.settings.hotkeys.terminalSearch.description',
  },
  pageSearch: {
    icon: Search,
    title: 'ui.settings.hotkeys.pageSearch.title',
    description: 'ui.settings.hotkeys.pageSearch.description',
  },
  saveFile: {
    icon: Save,
    title: 'ui.settings.hotkeys.saveFile.title',
    description: 'ui.settings.hotkeys.saveFile.description',
  },
} as const

export function HotkeySettingsPanel() {
  const { t } = useTranslation()
  const {
    settings: { hotkeys },
    updateHotkeySettings,
    resetHotkeySettings,
  } = useAppSettings()
  const [recordingHotkey, setRecordingHotkey] = useState<HotkeyAction | null>(null)
  const recorder = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!recordingHotkey) return
    setHotkeyCapturing(true)

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) return
      const modified = event.ctrlKey || event.metaKey || event.altKey
      if (event.key === 'Tab' && !modified) return
      if (document.activeElement !== recorder.current && event.key !== 'Escape') return
      event.preventDefault()
      if (event.repeat) return
      if (event.key === 'Escape') {
        recorder.current?.focus()
        setRecordingHotkey(null)
        return
      }
      if (!modified && !event.shiftKey && (event.key === 'Backspace' || event.key === 'Delete')) {
        updateHotkeySettings({ [recordingHotkey]: null })
        setRecordingHotkey(null)
        return
      }

      const nextHotkey = hotkeyFromKeyboardEvent(event)
      if (!nextHotkey) {
        toast.warning(t('ui.settings.hotkeys.toast.invalid'))
        return
      }

      const conflict = findHotkeyConflict(hotkeys, recordingHotkey, nextHotkey)
      if (conflict) {
        toast.warning(
          t('ui.settings.hotkeys.toast.conflict', {
            hotkey: formatHotkeyLabel(nextHotkey),
            action: t(actions[conflict].title),
          })
        )
        return
      }
      updateHotkeySettings({ [recordingHotkey]: nextHotkey })
      setRecordingHotkey(null)
      toast.success(t('ui.settings.hotkeys.toast.updated', { hotkey: formatHotkeyLabel(nextHotkey) }))
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      setHotkeyCapturing(false)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [hotkeys, recordingHotkey, updateHotkeySettings, t])

  return (
    <>
      <SettingsGroup>
        {HOTKEY_ACTIONS.map((key) => {
          const action = actions[key]
          const value = hotkeys[key]
          const title = t(action.title)
          const recording = recordingHotkey === key
          const label = recording
            ? t('ui.settings.hotkeys.recording')
            : formatHotkeyLabel(value, t('ui.settings.hotkeys.unset'))
          return (
            <SettingsActionRow
              key={key}
              icon={action.icon}
              title={title}
              description={t(action.description)}
              action={
                <div
                  className="flex items-center rounded-lg has-aria-pressed:bg-primary/8"
                  onBlur={(event) => {
                    if (recording && !event.currentTarget.contains(event.relatedTarget)) setRecordingHotkey(null)
                  }}
                >
                  <Button
                    ref={recording ? recorder : undefined}
                    type="button"
                    variant="ghost"
                    aria-pressed={recording}
                    aria-label={title + ' · ' + label}
                    className="h-9 cursor-pointer gap-2 px-1 text-muted-foreground hover:bg-transparent hover:text-primary aria-pressed:px-2.5 aria-pressed:text-primary"
                    onClick={(event) => {
                      event.currentTarget.focus()
                      setRecordingHotkey(recording ? null : key)
                    }}
                  >
                    {value && !recording ? (
                      <KbdGroup className="gap-1.5">
                        {value.split('+').map((token) => (
                          <Kbd
                            key={token}
                            className="h-7 min-w-7 rounded-md border bg-surface-subtle px-2 font-hotkey text-sm text-foreground shadow-[0_1px_0_var(--border)] transition-colors group-hover/button:border-primary/35 group-hover/button:bg-primary/5 group-hover/button:text-primary"
                          >
                            {formatHotkeyLabel(token)}
                          </Kbd>
                        ))}
                      </KbdGroup>
                    ) : (
                      <>
                        {label}
                        {recording && <Kbd className="bg-card font-hotkey text-primary">Esc</Kbd>}
                      </>
                    )}
                  </Button>
                  {recording && value && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="order-first h-5 cursor-pointer rounded-none border-r-primary/20 text-xs text-muted-foreground hover:bg-transparent hover:text-destructive"
                      aria-label={t('ui.settings.hotkeys.clear', { action: title })}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        recorder.current?.focus()
                        setRecordingHotkey(null)
                        updateHotkeySettings({ [key]: null })
                      }}
                    >
                      {t('ui.settings.hotkeys.clearButton')}
                    </Button>
                  )}
                </div>
              }
            />
          )
        })}
      </SettingsGroup>
      <SettingsResetCard
        description={t('ui.settings.hotkeys.resetDesc')}
        onReset={() => {
          resetHotkeySettings()
          setRecordingHotkey(null)
          toast.success(t('ui.settings.hotkeys.toast.reset'))
        }}
      />
    </>
  )
}
