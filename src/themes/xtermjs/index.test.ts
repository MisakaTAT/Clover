import { normalizeSettings } from '@/app/settings-store'
import { expect, it } from 'vitest'
import { loadXtermTheme, XTERM_THEME_LOADERS } from '@/themes/xtermjs'
import { defaultTerminalFont, terminalFontFamily } from '@/themes/xtermjs/fonts'
import { XTERM_THEME_NAMES } from '@/themes/xtermjs/names'

it.each([
  ['MacIntel', 'Menlo'],
  ['Win32', 'Consolas'],
  ['Linux x86_64', 'Liberation Mono'],
])('uses the native terminal font for %s', (platform, font) => {
  expect(defaultTerminalFont(platform)).toBe(font)
})

it('keeps saved font preferences ahead of the bundled and generic fallbacks', () => {
  const { terminal } = normalizeSettings({ terminal: { fontFamily: 'Menlo' } })
  expect(terminal.fallbackFont).toBeNull()
  expect(terminalFontFamily(terminal.fontFamily, terminal.fallbackFont)).toBe(
    '"Menlo", "Source Code Pro Variable", system-ui, sans-serif, monospace'
  )
  expect(terminalFontFamily('"JetBrains Mono", Menlo, ', 'Cascadia Mono')).toBe(
    '"JetBrains Mono", "Menlo", "Cascadia Mono", "Source Code Pro Variable", system-ui, sans-serif, monospace'
  )
  expect(terminalFontFamily('Source Code Pro', 'Source Code Pro')).toBe(
    '"Source Code Pro Variable", system-ui, sans-serif, monospace'
  )
  expect(terminalFontFamily('Geist Mono', null)).toBe(
    '"Geist Mono Variable", "Source Code Pro Variable", system-ui, sans-serif, monospace'
  )
  expect(terminalFontFamily('monospace', null)).toBe('monospace, "Source Code Pro Variable", system-ui, sans-serif')
})

it('clamps terminal fontSize and lineHeight to safe bounds', () => {
  expect(normalizeSettings({ terminal: { fontSize: 0, lineHeight: -0.5 } }).terminal).toMatchObject({
    fontSize: 8,
    lineHeight: 0,
  })
  expect(normalizeSettings({ terminal: { fontSize: 99, lineHeight: 5 } }).terminal).toMatchObject({
    fontSize: 50,
    lineHeight: 2,
  })
})

it('loads a terminal palette for every selectable theme', async () => {
  expect(Object.keys(XTERM_THEME_LOADERS).sort()).toEqual([...XTERM_THEME_NAMES].sort())
  const palettes = await Promise.all(XTERM_THEME_NAMES.map((theme) => loadXtermTheme(theme)))
  for (const palette of palettes) expect(palette.background).toBeTruthy()
})

it('loads the previous Parasio_Dark spelling as Paraiso_Dark without listing it twice', () => {
  expect(XTERM_THEME_NAMES).not.toContain('Parasio_Dark')
  expect(normalizeSettings({ terminal: { theme: 'Parasio_Dark' } }).terminal.theme).toBe('Paraiso_Dark')
})
