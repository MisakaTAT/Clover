import type { ITheme } from '@xterm/xterm'

const themes = import.meta.glob<ITheme>('./themes/*.ts', { eager: true, import: 'default' })

export const XTERM_THEME_MAP = Object.fromEntries(
  Object.entries(themes).map(([path, theme]) => [path.slice('./themes/'.length, -'.ts'.length), theme])
)
