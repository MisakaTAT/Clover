import { expect, it } from 'vitest'
import { XTERM_THEME_MAP } from './index'
import { XTERM_THEME_NAMES } from './names'

it('loads a terminal palette for every selectable theme', () => {
  expect(Object.keys(XTERM_THEME_MAP).sort()).toEqual([...XTERM_THEME_NAMES].sort())
  for (const theme of XTERM_THEME_NAMES) expect(XTERM_THEME_MAP[theme].background).toBeTruthy()
})
