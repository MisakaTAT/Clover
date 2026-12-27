import { describe, expect, it } from 'vitest'
import { DEFAULT_HOTKEYS, formatHotkeyLabel, matchHotkey, normalizeHotkeys } from '@/shared/lib/hotkeys'

function withPlatform(platform: string, run: () => void) {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'platform')

  Object.defineProperty(navigator, 'platform', {
    configurable: true,
    value: platform,
  })

  try {
    run()
  } finally {
    if (descriptor) {
      Object.defineProperty(navigator, 'platform', descriptor)
    } else {
      Reflect.deleteProperty(navigator, 'platform')
    }
  }
}

describe('formatHotkeyLabel', () => {
  it('omits separators on macOS', () => {
    withPlatform('MacIntel', () => {
      expect(formatHotkeyLabel('Mod+Shift+B')).toBe('⌘⇧B')
    })
  })

  it('keeps separators on Windows', () => {
    withPlatform('Win32', () => {
      expect(formatHotkeyLabel('Ctrl+Shift+B')).toBe('Shift+Ctrl+B')
    })
  })
})

it.each([
  ['MacIntel', 'Cmd'],
  ['Win32', 'Ctrl'],
])('resolves saved aliases and conflicts on %s', (platform, mod) => {
  withPlatform(platform, () => {
    expect(normalizeHotkeys({ commandPalette: mod + '+S', openTerminalSearch: 'Mod+S' })).toEqual({
      ...DEFAULT_HOTKEYS,
      commandPalette: 'Mod+S',
      saveFile: null,
    })
    expect(normalizeHotkeys({ commandPalette: 'k', openTerminalSearch: null })).toEqual({
      ...DEFAULT_HOTKEYS,
      openTerminalSearch: null,
    })
  })
})

it('leaves Shift+letter text input alone and still accepts function keys', () => {
  const input = document.body.appendChild(document.createElement('input'))
  try {
    input.focus()
    expect(matchHotkey(new KeyboardEvent('keydown', { key: 'J', shiftKey: true }), 'Shift+J')).toBe(false)
    expect(matchHotkey(new KeyboardEvent('keydown', { key: 'F12' }), 'F12')).toBe(true)
  } finally {
    input.remove()
  }
})
