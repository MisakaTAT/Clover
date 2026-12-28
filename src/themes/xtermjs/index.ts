import { useEffect, useState } from 'react'
import type { ITheme } from '@xterm/xterm'
import draculaTheme from '@/themes/xtermjs/themes/Dracula'

const themeModules = import.meta.glob<ITheme>(['./themes/*.ts', '!./themes/Dracula.ts'], { import: 'default' })

export const XTERM_THEME_LOADERS: Record<string, () => Promise<ITheme>> = {
  Dracula: () => Promise.resolve(draculaTheme),
  ...Object.fromEntries(
    Object.entries(themeModules).map(([path, loader]) => [path.slice('./themes/'.length, -'.ts'.length), loader])
  ),
}

export const DEFAULT_XTERM_THEME: ITheme = draculaTheme

const themeCache = new Map<string, ITheme>([['Dracula', draculaTheme]])
const inflight = new Map<string, Promise<ITheme>>()

export function getLoadedXtermTheme(name: string): ITheme | undefined {
  return themeCache.get(name)
}

export async function loadXtermTheme(name: string): Promise<ITheme> {
  const cached = themeCache.get(name)
  if (cached) return cached
  const loader = XTERM_THEME_LOADERS[name]
  if (!loader) return DEFAULT_XTERM_THEME
  let pending = inflight.get(name)
  if (!pending) {
    pending = loader()
      .then((theme) => {
        themeCache.set(name, theme)
        return theme
      })
      .finally(() => {
        inflight.delete(name)
      })
    inflight.set(name, pending)
  }
  return pending
}

let allThemesPromise: Promise<Record<string, ITheme>> | null = null

export function loadAllXtermThemes(): Promise<Record<string, ITheme>> {
  if (!allThemesPromise) {
    allThemesPromise = Promise.all(
      Object.keys(XTERM_THEME_LOADERS).map(async (name) => [name, await loadXtermTheme(name)] as const)
    ).then((entries) => Object.fromEntries(entries))
  }
  return allThemesPromise
}

export function useXtermTheme(name: string): ITheme {
  const [loaded, setLoaded] = useState<{ name: string; theme: ITheme } | null>(() => {
    const cached = getLoadedXtermTheme(name)
    return cached ? { name, theme: cached } : null
  })

  useEffect(() => {
    if (getLoadedXtermTheme(name)) return
    let active = true
    void loadXtermTheme(name).then((theme) => {
      if (active) setLoaded({ name, theme })
    })
    return () => {
      active = false
    }
  }, [name])

  return getLoadedXtermTheme(name) ?? (loaded?.name === name ? loaded.theme : DEFAULT_XTERM_THEME)
}
