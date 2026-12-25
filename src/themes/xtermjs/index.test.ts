import { normalizeSettings } from '@/app/settings-store'
import { expect, it } from 'vitest'
import { XTERM_THEME_MAP } from '@/themes/xtermjs'
import { defaultTerminalFont, terminalFontFamily } from '@/themes/xtermjs/fonts'
import { XTERM_THEME_NAMES } from '@/themes/xtermjs/names'

it.each([
  ['MacIntel', 'Menlo'],
  ['Win32', 'Consolas'],
  ['Linux x86_64', 'Liberation Mono'],
])('uses the native terminal font for %s', (platform, font) => {
  expect(defaultTerminalFont(platform)).toBe(font)
})

it('keeps saved font preferences ahead of the bundled and generic monospace fallbacks', () => {
  const { terminal } = normalizeSettings({ terminal: { fontFamily: 'Menlo' } })
  expect(terminal.fallbackFont).toBeNull()
  expect(terminalFontFamily(terminal.fontFamily, terminal.fallbackFont)).toBe(
    '"Menlo", "Source Code Pro Variable", monospace'
  )
  expect(terminalFontFamily('"JetBrains Mono", Menlo, ', 'Cascadia Mono')).toBe(
    '"JetBrains Mono", "Menlo", "Cascadia Mono", "Source Code Pro Variable", monospace'
  )
  expect(terminalFontFamily('Source Code Pro', 'Source Code Pro')).toBe('"Source Code Pro Variable", monospace')
})

it('loads a terminal palette for every selectable theme', () => {
  expect(Object.keys(XTERM_THEME_MAP).sort()).toEqual([...XTERM_THEME_NAMES].sort())
  for (const theme of XTERM_THEME_NAMES) expect(XTERM_THEME_MAP[theme].background).toBeTruthy()
})

it('loads the previous Parasio_Dark spelling as Paraiso_Dark without listing it twice', () => {
  expect(XTERM_THEME_NAMES).not.toContain('Parasio_Dark')
  expect(normalizeSettings({ terminal: { theme: 'Parasio_Dark' } }).terminal.theme).toBe('Paraiso_Dark')
})
