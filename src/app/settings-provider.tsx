import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { applyLanguage } from '@/app/i18n'
import { useTheme } from '@/app/theme'
import { normalizeHotkeys } from '@/shared/lib/hotkeys'
import {
  APP_SETTINGS_STORAGE_KEY,
  AppSettingsContext,
  TableSettingsContext,
  DEFAULT_SETTINGS,
  normalizeSettings,
  normalizeTerminal,
  loadSettings,
  type AppSettingsContextValue,
  type TableSettingsContextValue,
} from '@/app/settings-store'

function splitSettings({ tables, ...settings }: ReturnType<typeof loadSettings>) {
  return { settings, tables }
}

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const { setTheme } = useTheme()
  const [initial] = useState(() => splitSettings(loadSettings()))
  const [settings, setSettings] = useState(initial.settings)
  const [tables, setTables] = useState(initial.tables)

  useEffect(() => {
    window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({ ...settings, tables }))
  }, [settings, tables])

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

  const updateTableSettings: TableSettingsContextValue['updateTableSettings'] = useCallback((key, value) => {
    setTables((current) => {
      const next = { ...current }
      if (value) next[key] = value
      else delete next[key]
      return next
    })
  }, [])

  const setUpdateChannel: AppSettingsContextValue['setUpdateChannel'] = useCallback((updateChannel) => {
    setSettings((current) => ({ ...current, updateChannel }))
  }, [])

  const setAutoDownloadUpdates: AppSettingsContextValue['setAutoDownloadUpdates'] = useCallback(
    (autoDownloadUpdates) => {
      setSettings((current) => ({ ...current, autoDownloadUpdates }))
    },
    []
  )

  const setAutoCheckUpdates: AppSettingsContextValue['setAutoCheckUpdates'] = useCallback((autoCheckUpdates) => {
    setSettings((current) => ({ ...current, autoCheckUpdates }))
  }, [])

  const setUpdateCheckInterval: AppSettingsContextValue['setUpdateCheckInterval'] = useCallback(
    (updateCheckInterval) => {
      setSettings((current) => ({ ...current, updateCheckInterval }))
    },
    []
  )

  const updateLanguage: AppSettingsContextValue['updateLanguage'] = useCallback((language) => {
    setSettings((current) => ({ ...current, language }))
  }, [])

  const updateHotkeySettings: AppSettingsContextValue['updateHotkeySettings'] = useCallback((patch) => {
    setSettings((current) => ({
      ...current,
      hotkeys: normalizeHotkeys({ ...current.hotkeys, ...patch }),
    }))
  }, [])

  const updateTerminalSettings: AppSettingsContextValue['updateTerminalSettings'] = useCallback((patch) => {
    setSettings((current) => ({
      ...current,
      terminal: normalizeTerminal({ ...current.terminal, ...patch }),
    }))
  }, [])

  const resetSettings = useCallback(() => {
    const defaults = splitSettings(DEFAULT_SETTINGS)
    setSettings(defaults.settings)
    setTables(defaults.tables)
  }, [])

  const restoreSettings: AppSettingsContextValue['restoreSettings'] = useCallback((input) => {
    const next = splitSettings(normalizeSettings(input))
    setSettings(next.settings)
    setTables(next.tables)
  }, [])

  const resetGeneralSettings = useCallback(() => {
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
  }, [setTheme])

  const resetHotkeySettings: AppSettingsContextValue['resetHotkeySettings'] = useCallback(() => {
    setSettings((current) => ({
      ...current,
      hotkeys: DEFAULT_SETTINGS.hotkeys,
    }))
  }, [])

  const resetTerminalSettings: AppSettingsContextValue['resetTerminalSettings'] = useCallback(() => {
    setSettings((current) => ({
      ...current,
      terminal: DEFAULT_SETTINGS.terminal,
    }))
  }, [])

  const appValue = useMemo<AppSettingsContextValue>(
    () => ({
      settings,
      setUpdateChannel,
      setAutoDownloadUpdates,
      setAutoCheckUpdates,
      setUpdateCheckInterval,
      updateLanguage,
      updateHotkeySettings,
      updateTerminalSettings,
      resetSettings,
      restoreSettings,
      resetGeneralSettings,
      resetHotkeySettings,
      resetTerminalSettings,
    }),
    [
      settings,
      setUpdateChannel,
      setAutoDownloadUpdates,
      setAutoCheckUpdates,
      setUpdateCheckInterval,
      updateLanguage,
      updateHotkeySettings,
      updateTerminalSettings,
      resetSettings,
      restoreSettings,
      resetGeneralSettings,
      resetHotkeySettings,
      resetTerminalSettings,
    ]
  )

  const tableValue = useMemo(() => ({ tables, updateTableSettings }), [tables, updateTableSettings])

  return (
    <AppSettingsContext.Provider value={appValue}>
      <TableSettingsContext.Provider value={tableValue}>{children}</TableSettingsContext.Provider>
    </AppSettingsContext.Provider>
  )
}
