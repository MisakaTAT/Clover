import { MISSING_VALUE } from '@/shared/lib/format'

export const DEFAULT_HOTKEYS = {
  commandPalette: 'Mod+K',
  openTerminalSearch: 'Mod+F',
  pageSearch: 'Mod+F',
  saveFile: 'Mod+S',
}

export type HotkeyAction = keyof typeof DEFAULT_HOTKEYS
export type Hotkeys = Record<HotkeyAction, string | null>
export const HOTKEY_ACTIONS = Object.keys(DEFAULT_HOTKEYS) as HotkeyAction[]

const MODIFIER_ORDER = ['Mod', 'Shift', 'Alt', 'Ctrl', 'Meta']
const FUNCTION_KEY = /^F([1-9]|1\d|2[0-4])$/
const IGNORED_KEYS = new Set(['Escape', 'Dead', 'Process', 'Unidentified', 'AltGraph'])

function isMacPlatform() {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform)
}

function normalizeKeyToken(token: string): string {
  const trimmed = token.trim()
  if (!trimmed) return ''
  const lower = trimmed.toLowerCase()
  if (lower === 'cmd' || lower === 'command' || lower === 'meta') return 'Meta'
  if (lower === 'ctrl' || lower === 'control') return 'Ctrl'
  if (lower === 'mod') return 'Mod'
  if (lower === 'alt' || lower === 'option') return 'Alt'
  if (lower === 'shift') return 'Shift'
  if (lower === 'esc') return 'Escape'
  if (lower === 'space') return 'Space'
  if (lower === 'plus') return 'Plus'
  return trimmed[0].toUpperCase() + trimmed.slice(1)
}

function splitHotkey(value: string, primary?: string) {
  const tokens = value.split('+').map((token) => {
    const key = normalizeKeyToken(token)
    return key === primary ? 'Mod' : key
  })
  const modifiers = MODIFIER_ORDER.filter((modifier) => tokens.includes(modifier))
  const keys = tokens.filter((token) => !MODIFIER_ORDER.includes(token))
  return { modifiers, keys }
}

export function normalizeHotkey(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const { modifiers, keys } = splitHotkey(value, isMacPlatform() ? 'Meta' : 'Ctrl')
  const key = keys[0]
  if (keys.length !== 1 || !key || IGNORED_KEYS.has(key)) return null
  if (!modifiers.length && !FUNCTION_KEY.test(key)) return null
  return [...modifiers, key].join('+')
}

export function findHotkeyConflict(hotkeys: Partial<Hotkeys>, action: HotkeyAction, shortcut: string) {
  // Terminal search consumes the event before page search in a visible terminal.
  return HOTKEY_ACTIONS.find((other) => {
    if (other === action || hotkeys[other] !== shortcut) return false
    return !(
      (action === 'pageSearch' && other === 'openTerminalSearch') ||
      (action === 'openTerminalSearch' && other === 'pageSearch')
    )
  })
}

export function normalizeHotkeys(value?: Partial<Record<HotkeyAction, unknown>>): Hotkeys {
  const result: Partial<Hotkeys> = {}
  // Keep saved bindings ahead of defaults added in later versions. Null means explicitly cleared.
  for (const action of HOTKEY_ACTIONS) {
    const saved = value?.[action]
    const shortcut = normalizeHotkey(saved)
    if (saved === null || (shortcut && !findHotkeyConflict(result, action, shortcut))) result[action] = shortcut
  }
  for (const action of HOTKEY_ACTIONS) {
    if (action in result) continue
    const fallback = DEFAULT_HOTKEYS[action]
    result[action] = findHotkeyConflict(result, action, fallback) ? null : fallback
  }
  return result as Hotkeys
}

/**
 * 纯函数拿不到 t()，未设置时的文案由调用方传入；默认给一个语言无关的破折号。
 */
export function formatHotkeyLabel(value: string | null | undefined, unsetLabel = MISSING_VALUE) {
  if (!value) return unsetLabel
  const { modifiers, keys } = splitHotkey(value)

  const symbols: Record<string, string> = isMacPlatform()
    ? { Mod: '\u2318', Meta: '\u2318', Ctrl: '\u2303', Alt: '\u2325', Shift: '\u21e7' }
    : { Mod: 'Ctrl', Meta: 'Win', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' }
  const separator = isMacPlatform() ? '' : '+'

  symbols.Plus = '+'
  return [...modifiers, ...keys].map((token) => symbols[token] ?? token).join(separator)
}

/**
 * 录制热键时，录制器和所有热键消费者都挂在 window 上，同一个事件两边都收得到 --
 * preventDefault 只阻止默认行为，拦不住其他监听器。所以录制期间统一让匹配失效。
 */
let capturing = false

export function setHotkeyCapturing(value: boolean) {
  capturing = value
}

export function matchHotkey(event: KeyboardEvent, hotkey: string | null | undefined) {
  if (!hotkey || capturing || event.isComposing || event.defaultPrevented) return false
  if (hotkey !== hotkeyFromKeyboardEvent(event)) return false
  // Allow existing Shift+letter shortcuts without swallowing uppercase text in editors.
  if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) {
    return !document.activeElement?.closest('input, textarea, [contenteditable=true], .monaco-editor, .xterm')
  }
  return true
}

export function hotkeyFromKeyboardEvent(event: KeyboardEvent): string | null {
  if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    return FUNCTION_KEY.test(event.key) ? event.key : null
  }
  const key = normalizeKeyToken(event.key === ' ' ? 'Space' : event.key === '+' ? 'Plus' : event.key)
  if (!key || MODIFIER_ORDER.includes(key) || IGNORED_KEYS.has(key)) return null

  const tokens: string[] = []
  const mac = isMacPlatform()
  if (mac ? event.metaKey : event.ctrlKey) tokens.push('Mod')
  if (event.shiftKey) tokens.push('Shift')
  if (event.altKey) tokens.push('Alt')
  if (mac && event.ctrlKey) tokens.push('Ctrl')
  if (!mac && event.metaKey) tokens.push('Meta')
  tokens.push(key)
  return tokens.join('+')
}
