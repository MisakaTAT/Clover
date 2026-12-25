import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyLanguage } from '@/app/i18n'
import { WindowThemeSync } from '@/app/providers'
import * as theme from '@/app/theme'
import { commands } from '@/types/app-bindings'

let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(commands, 'updateTrayLocale').mockResolvedValue(undefined)
  vi.spyOn(commands, 'updateWindowTheme').mockResolvedValue(undefined)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  document.documentElement.lang = 'en'
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('syncs document.documentElement.lang when applying language settings', () => {
  for (const lang of ['zh-CN', 'ja', 'en'] as const) {
    applyLanguage(lang)
    expect(document.documentElement.lang).toBe(lang)
    expect(commands.updateTrayLocale).toHaveBeenLastCalledWith(lang)
  }
})

it('syncs the native window theme when resolvedTheme becomes available and changes', () => {
  const spy = vi.spyOn(theme, 'useTheme')
  spy.mockReturnValue({
    theme: 'system',
    resolvedTheme: undefined,
    themes: ['light', 'dark', 'system'],
    setTheme: vi.fn(),
  })
  act(() => root.render(<WindowThemeSync />))
  expect(commands.updateWindowTheme).not.toHaveBeenCalled()

  spy.mockReturnValue({ theme: 'dark', resolvedTheme: 'dark', themes: ['light', 'dark', 'system'], setTheme: vi.fn() })
  act(() => root.render(<WindowThemeSync />))
  expect(commands.updateWindowTheme).toHaveBeenLastCalledWith('dark')

  spy.mockReturnValue({
    theme: 'light',
    resolvedTheme: 'light',
    themes: ['light', 'dark', 'system'],
    setTheme: vi.fn(),
  })
  act(() => root.render(<WindowThemeSync />))
  expect(commands.updateWindowTheme).toHaveBeenLastCalledWith('light')
})
