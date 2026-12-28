import { useEffect, useState, type ReactNode } from 'react'
import { applyLanguage } from '@/app/i18n'
import { useTheme } from '@/app/theme'
import { normalizeHotkeys } from '@/shared/lib/hotkeys'
import {
  APP_SETTINGS_STORAGE_KEY,
  AppSettingsContext,
  DEFAULT_SETTINGS,
  normalizeSettings,
  normalizeTerminal,
  loadSettings,
  type AppSettingsContextValue,
} from '@/app/settings-store'

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const { setTheme } = useTheme()
  const [settings, setSettings] = useState(() => loadSettings())

  useEffect(() => {
    window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
  }, [settings])

  useEffect(() => {
    applyLanguage(settings.language)
  }, [settings.language])

  // 跟随系统时，系统语言在运行中变化也要跟上
  useEffect(() => {
    if (settings.language !== 'system') return
    const handler = () => applyLanguage('system')
    window.addEventListener('languagechange', handler)
    return () => window.removeEventListener('languagechange', handler)
  }, [settings.language])

  const updateTableSettings: AppSettingsContextValue['updateTableSettings'] = (key, value) => {
    setSettings((current) => {
      const tables = { ...current.tables }
      if (value) tables[key] = value
      else delete tables[key]
      return { ...current, tables }
    })
  }

  const updateLanguage: AppSettingsContextValue['updateLanguage'] = (language) => {
    setSettings((current) => ({ ...current, language }))
  }

  const updateHotkeySettings: AppSettingsContextValue['updateHotkeySettings'] = (patch) => {
    setSettings((current) => ({
      ...current,
      hotkeys: normalizeHotkeys({ ...current.hotkeys, ...patch }),
    }))
  }

  const updateTerminalSettings: AppSettingsContextValue['updateTerminalSettings'] = (patch) => {
    setSettings((current) => ({
      ...current,
      terminal: normalizeTerminal({ ...current.terminal, ...patch }),
    }))
  }

  const resetSettings = () => {
    setSettings(DEFAULT_SETTINGS)
  }

  const resetGeneralSettings = () => {
    const { language, autoCheckUpdates, updateCheckInterval, autoDownloadUpdates, updateChannel } = DEFAULT_SETTINGS
    setSettings((current) => ({
      ...current,
      language,
      autoCheckUpdates,
      updateCheckInterval,
      autoDownloadUpdates,
      updateChannel,
    }))
    setTheme('system')
  }

  const resetHotkeySettings: AppSettingsContextValue['resetHotkeySettings'] = () => {
    setSettings((current) => ({
      ...current,
      hotkeys: DEFAULT_SETTINGS.hotkeys,
    }))
  }

  const resetTerminalSettings: AppSettingsContextValue['resetTerminalSettings'] = () => {
    setSettings((current) => ({
      ...current,
      terminal: DEFAULT_SETTINGS.terminal,
    }))
  }

  return (
    <AppSettingsContext.Provider
      value={{
        settings,
        setUpdateChannel: (updateChannel) => setSettings((current) => ({ ...current, updateChannel })),
        setAutoDownloadUpdates: (autoDownloadUpdates) =>
          setSettings((current) => ({ ...current, autoDownloadUpdates })),
        setAutoCheckUpdates: (autoCheckUpdates) => setSettings((current) => ({ ...current, autoCheckUpdates })),
        setUpdateCheckInterval: (updateCheckInterval) =>
          setSettings((current) => ({ ...current, updateCheckInterval })),
        updateLanguage,
        updateTableSettings,
        updateHotkeySettings,
        updateTerminalSettings,
        resetSettings,
        restoreSettings: (input) => setSettings(normalizeSettings(input)),
        resetGeneralSettings,
        resetHotkeySettings,
        resetTerminalSettings,
      }}
    >
      {children}
    </AppSettingsContext.Provider>
  )
}
