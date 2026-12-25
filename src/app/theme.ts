import { useTheme } from 'next-themes'
import { flushSync } from 'react-dom'
import { prefersReducedMotion } from '@/shared/lib/motion'

export { useTheme }

export function useIsLightMode() {
  return useTheme().resolvedTheme !== 'dark'
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => {
    ready: Promise<void>
    finished: Promise<void>
  }
}

export function runThemeTransition(trigger: Element, apply: () => void) {
  const doc = document as DocumentWithViewTransition

  if (!doc.startViewTransition || prefersReducedMotion()) {
    apply()
    return
  }

  const rect = trigger.getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))

  const root = document.documentElement
  root.style.setProperty('--theme-x', `${x}px`)
  root.style.setProperty('--theme-y', `${y}px`)
  root.style.setProperty('--theme-r', `${radius}px`)

  doc.startViewTransition(() => flushSync(apply))
}
