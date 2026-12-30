import { tablePreferences, type TablePreferences } from '@/shared/components/data-table/preferences'
import { createContext, useContext } from 'react'
import { isSupportedLanguage, type LanguageSetting } from '@/app/i18n'
import { XTERM_THEME_NAMES } from '@/themes/xtermjs/names'
import { defaultTerminalFont } from '@/themes/xtermjs/fonts'
import type { UpdateChannel } from '@/types/app-bindings'
import { DEFAULT_HOTKEYS, normalizeHotkeys, type Hotkeys } from '@/shared/lib/hotkeys'

export const APP_SETTINGS_STORAGE_KEY = 'clover-settings'

export type TerminalFrontend = 'xterm-dom' | 'xterm-webgl'
export type TerminalCursorStyle = 'block' | 'underline' | 'bar'
export type TerminalThemeName = (typeof XTERM_THEME_NAMES)[number]
export type UpdateCheckInterval = '30m' | '1h' | '6h' | '24h'

interface AppSettings {
  updateChannel: UpdateChannel
  autoCheckUpdates: boolean
  updateCheckInterval: UpdateCheckInterval
  autoDownloadUpdates: boolean
  tables: Record<string, TablePreferences>
  language: LanguageSetting
  hotkeys: Hotkeys
  terminal: {
    frontend: TerminalFrontend
    theme: TerminalThemeName
    scrollback: number
    ligatures: boolean
    fontFamily: string
    fallbackFont: string | null
    fontSize: number
    cursorStyle: TerminalCursorStyle
    cursorBlink: boolean
    lineHeight: number
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  updateChannel: 'preview',
  autoCheckUpdates: true,
  updateCheckInterval: '6h',
  autoDownloadUpdates: false,
  language: 'system',
  hotkeys: DEFAULT_HOTKEYS,
  terminal: {
    frontend: 'xterm-webgl',
    theme: 'Dracula',
    scrollback: 25000,
    ligatures: true,
    fontFamily: defaultTerminalFont(navigator.platform),
    fallbackFont: null,
    fontSize: 14,
    cursorStyle: 'block',
    cursorBlink: true,
    lineHeight: 0,
  },
  tables: {},
}

export interface AppSettingsContextValue {
  settings: Omit<AppSettings, 'tables'>
  setUpdateChannel: (channel: UpdateChannel) => void
  setAutoCheckUpdates: (enabled: boolean) => void
  setUpdateCheckInterval: (interval: UpdateCheckInterval) => void
  setAutoDownloadUpdates: (enabled: boolean) => void
  updateLanguage: (language: LanguageSetting) => void
  updateHotkeySettings: (patch: Partial<AppSettings['hotkeys']>) => void
  updateTerminalSettings: (patch: Partial<AppSettings['terminal']>) => void
  resetSettings: () => void
  restoreSettings: (input: unknown) => void
  resetGeneralSettings: () => void
  resetHotkeySettings: () => void
  resetTerminalSettings: () => void
}

export interface TableSettingsContextValue {
  tables: Record<string, TablePreferences>
  updateTableSettings: (key: string, value: TablePreferences | undefined) => void
}

export const AppSettingsContext = createContext<AppSettingsContextValue | null>(null)
export const TableSettingsContext = createContext<TableSettingsContextValue | null>(null)

export const MAX_TERMINAL_SCROLLBACK = 500_000

function clampScrollback(value: unknown) {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_SETTINGS.terminal.scrollback
  return Math.min(MAX_TERMINAL_SCROLLBACK, Math.max(0, Math.round(numeric)))
}

function clampFontSize(value: unknown) {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_SETTINGS.terminal.fontSize
  return Math.min(50, Math.max(8, Math.round(numeric)))
}

function clampLineHeight(value: unknown) {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_SETTINGS.terminal.lineHeight
  return Math.min(2, Math.max(0, Math.round(numeric * 100) / 100))
}

function normalizeFontFamily(value: unknown) {
  return typeof value === 'string' ? value.trim() || null : null
}

const THEME_NAME_SET: ReadonlySet<string> = new Set(XTERM_THEME_NAMES)

function normalizeTerminalTheme(value: unknown): TerminalThemeName {
  if (typeof value !== 'string') return DEFAULT_SETTINGS.terminal.theme
  if (value === 'Parasio_Dark') return 'Paraiso_Dark'
  return THEME_NAME_SET.has(value) ? (value as TerminalThemeName) : DEFAULT_SETTINGS.terminal.theme
}

function normalizeLanguage(value: unknown): LanguageSetting {
  if (value === 'system' || isSupportedLanguage(value)) return value
  return DEFAULT_SETTINGS.language
}

function normalizeBoolean(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback
}

type RawSection<T> = Partial<Record<keyof T, unknown>>

export function normalizeTerminal(value?: RawSection<AppSettings['terminal']>): AppSettings['terminal'] {
  const defaults = DEFAULT_SETTINGS.terminal
  const frontend = value?.frontend === 'xterm-canvas' ? 'xterm-dom' : value?.frontend
  const cursorStyle = value?.cursorStyle
  return {
    frontend: frontend === 'xterm-dom' || frontend === 'xterm-webgl' ? frontend : defaults.frontend,
    theme: normalizeTerminalTheme(value?.theme),
    scrollback: clampScrollback(value?.scrollback),
    ligatures: normalizeBoolean(value?.ligatures, defaults.ligatures),
    fontFamily: normalizeFontFamily(value?.fontFamily) ?? defaults.fontFamily,
    fallbackFont: normalizeFontFamily(value?.fallbackFont),
    fontSize: clampFontSize(value?.fontSize),
    cursorStyle:
      cursorStyle === 'block' || cursorStyle === 'underline' || cursorStyle === 'bar'
        ? cursorStyle
        : defaults.cursorStyle,
    cursorBlink: normalizeBoolean(value?.cursorBlink, defaults.cursorBlink),
    lineHeight: clampLineHeight(value?.lineHeight),
  }
}

export function normalizeSettings(input: unknown): AppSettings {
  if (!input || typeof input !== 'object') return DEFAULT_SETTINGS

  const raw = input as RawSection<AppSettings> & {
    hotkeys?: RawSection<AppSettings['hotkeys']>
    terminal?: RawSection<AppSettings['terminal']>
  }

  return {
    updateChannel:
      raw.updateChannel === 'stable' || raw.updateChannel === 'preview'
        ? raw.updateChannel
        : DEFAULT_SETTINGS.updateChannel,
    autoCheckUpdates: normalizeBoolean(raw.autoCheckUpdates, DEFAULT_SETTINGS.autoCheckUpdates),
    updateCheckInterval:
      raw.updateCheckInterval === '30m' ||
      raw.updateCheckInterval === '1h' ||
      raw.updateCheckInterval === '6h' ||
      raw.updateCheckInterval === '24h'
        ? raw.updateCheckInterval
        : DEFAULT_SETTINGS.updateCheckInterval,
    autoDownloadUpdates: normalizeBoolean(raw.autoDownloadUpdates, DEFAULT_SETTINGS.autoDownloadUpdates),
    tables: tablePreferences.parse(raw.tables),
    language: normalizeLanguage(raw.language),
    hotkeys: normalizeHotkeys(raw.hotkeys),
    terminal: normalizeTerminal(raw.terminal),
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(APP_SETTINGS_STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    return normalizeSettings(JSON.parse(raw))
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function useAppSettings() {
  const ctx = useContext(AppSettingsContext)
  if (!ctx) throw new Error('useAppSettings must be used within AppSettingsProvider')
  return ctx
}

export function useTableSettings() {
  const ctx = useContext(TableSettingsContext)
  if (!ctx) throw new Error('useTableSettings must be used within AppSettingsProvider')
  return ctx
}
