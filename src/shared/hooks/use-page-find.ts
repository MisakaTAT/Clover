import { useEffect } from 'react'
import { matchHotkey } from '@/shared/lib/hotkeys'

export function usePageFind(hotkey: string | null) {
  useEffect(() => {
    if (!hotkey) return
    const find = (event: KeyboardEvent) => {
      if (!matchHotkey(event, hotkey)) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      const focused = document.activeElement
      if (focused?.closest('.monaco-editor, .xterm, [contenteditable=true], textarea')) return
      const input = document.querySelector<HTMLInputElement>('main input[data-page-search]')
      if (!input || input.closest('[inert], [hidden], [aria-hidden=true]')) return
      event.preventDefault()
      input.focus()
      input.select()
    }
    window.addEventListener('keydown', find)
    return () => window.removeEventListener('keydown', find)
  }, [hotkey])
}
