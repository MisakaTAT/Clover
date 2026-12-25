import { normalizeSettings } from '@/app/settings-store'
import { expect, it } from 'vitest'
import { XTERM_THEME_MAP } from '@/themes/xtermjs'
import { XTERM_THEME_NAMES } from '@/themes/xtermjs/names'

it('loads a terminal palette for every selectable theme', () => {
  expect(Object.keys(XTERM_THEME_MAP).sort()).toEqual([...XTERM_THEME_NAMES].sort())
  for (const theme of XTERM_THEME_NAMES) expect(XTERM_THEME_MAP[theme].background).toBeTruthy()
})

it('loads the previous Parasio_Dark spelling as Paraiso_Dark without listing it twice', () => {
  expect(XTERM_THEME_NAMES).not.toContain('Parasio_Dark')
  expect(normalizeSettings({ terminal: { theme: 'Parasio_Dark' } }).terminal.theme).toBe('Paraiso_Dark')
})
