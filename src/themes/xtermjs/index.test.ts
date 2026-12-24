import { expect, it } from 'vitest'
import { XTERM_THEME_MAP } from '@/themes/xtermjs'
import { XTERM_THEME_NAMES } from '@/themes/xtermjs/names'

it('loads a terminal palette for every selectable theme', () => {
  expect(Object.keys(XTERM_THEME_MAP).sort()).toEqual([...XTERM_THEME_NAMES].sort())
  for (const theme of XTERM_THEME_NAMES) expect(XTERM_THEME_MAP[theme].background).toBeTruthy()
})
