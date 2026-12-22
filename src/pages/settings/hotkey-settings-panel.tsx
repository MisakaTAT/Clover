import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppSettings } from '@/app/settings-store'
import { SettingsActionRow, SettingsGroup, SettingsResetCard } from '@/pages/settings/settings-panel-shell'
import { toast } from '@/shared/components/toast'
import { formatHotkeyLabel, hotkeyFromKeyboardEvent, setHotkeyCapturing } from '@/shared/lib/hotkeys'
import { Command, Pencil, Terminal } from 'lucide-react'
import { Kbd, KbdGroup } from '@/shared/ui/kbd'
import { Button } from '@/shared/ui/button'

export function HotkeySettingsPanel() {
  const { t } = useTranslation()
  const {
    settings: {
      hotkeys: { commandPalette, openTerminalSearch },
    },
    updateHotkeySettings,
    resetHotkeySettings,
  } = useAppSettings()
  const [recordingHotkey, setRecordingHotkey] = useState<'commandPalette' | 'openTerminalSearch' | null>(null)

  useEffect(() => {
    if (!recordingHotkey) return
    setHotkeyCapturing(true)

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || event.key === 'Control') return
      if (event.key === 'Escape') {
        event.preventDefault()
        setRecordingHotkey(null)
        return
      }

      const nextHotkey = hotkeyFromKeyboardEvent(event)
      if (!nextHotkey) return

      event.preventDefault()
      updateHotkeySettings({ [recordingHotkey]: nextHotkey })
      setRecordingHotkey(null)
      toast.success(t('ui.settings.hotkeys.toast.updated', { hotkey: formatHotkeyLabel(nextHotkey) }))
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      setHotkeyCapturing(false)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [recordingHotkey, updateHotkeySettings, t])

  return (
    <>
      <SettingsGroup>
        {(
          [
            [
              'commandPalette',
              commandPalette,
              Command,
              t('ui.settings.hotkeys.commandPalette.title'),
              t('ui.settings.hotkeys.commandPalette.description'),
            ],
            [
              'openTerminalSearch',
              openTerminalSearch,
              Terminal,
              t('ui.settings.hotkeys.terminalSearch.title'),
              t('ui.settings.hotkeys.terminalSearch.description'),
            ],
          ] as const
        ).map(([key, value, Icon, title, description]) => {
          const recording = recordingHotkey === key
          return (
            <SettingsActionRow
              key={key}
              icon={Icon}
              title={title}
              description={description}
              action={
                <Button
                  type="button"
                  variant={recording ? 'outline' : 'ghost'}
                  aria-pressed={recording}
                  aria-label={
                    title + ' · ' + (recording ? t('ui.settings.hotkeys.recording') : formatHotkeyLabel(value))
                  }
                  className="h-9 gap-3 aria-pressed:border-primary aria-pressed:text-primary"
                  onBlur={() => {
                    if (recording) setRecordingHotkey(null)
                  }}
                  onClick={(event) => {
                    event.currentTarget.focus()
                    setRecordingHotkey(recording ? null : key)
                  }}
                >
                  {recording ? (
                    <>
                      {t('ui.settings.hotkeys.recording')}
                      <Kbd>Esc</Kbd>
                    </>
                  ) : (
                    <>
                      <KbdGroup>
                        {value
                          ? value.split('+').map((key) => (
                              <Kbd
                                key={key}
                                className="h-6 min-w-6 border border-b-2 bg-background px-1.5 font-hotkey text-sm text-foreground"
                              >
                                {formatHotkeyLabel(key)}
                              </Kbd>
                            ))
                          : t('ui.settings.hotkeys.unset')}
                      </KbdGroup>
                      <Pencil className="size-3.5 text-muted-foreground" />
                    </>
                  )}
                </Button>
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
