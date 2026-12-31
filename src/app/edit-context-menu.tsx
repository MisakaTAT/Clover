import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ClipboardPaste, Copy, Scissors, TextSelect } from 'lucide-react'
import { isEditableTarget, resolveEventElement } from '@/app/init-context-menu-guard'
import { copyText, readClipboardText } from '@/shared/lib/clipboard'
import { toastAppError } from '@/shared/lib/errors'
import { formatHotkeyLabel } from '@/shared/lib/hotkeys'

type MenuState =
  | {
      kind: 'editable'
      x: number
      y: number
      target: HTMLElement
      canCut: boolean
      canCopy: boolean
      canPaste: boolean
      canSelectAll: boolean
    }
  | {
      kind: 'selection'
      x: number
      y: number
      text: string
    }

const VIEWPORT_MARGIN = 8

function getSelectedEditableText(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
  }
  return window.getSelection()?.toString() ?? ''
}

function replaceSelectedText(el: HTMLElement, text: string) {
  el.focus({ preventScroll: true })
  if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) {
    return
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? el.value.length
    const end = el.selectionEnd ?? el.value.length
    const nextValue = el.value.slice(0, start) + text + el.value.slice(end)
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (setter) setter.call(el, nextValue)
    else el.value = nextValue
    const caret = start + text.length
    el.setSelectionRange(caret, caret)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
}

function selectAllEditable(el: HTMLElement) {
  el.focus({ preventScroll: true })
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.select()
    return
  }
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(el)
  selection.removeAllRanges()
  selection.addRange(range)
}

function resolveMenuState(event: MouseEvent): MenuState | null {
  const element = resolveEventElement(event.target)
  if (!element || element.closest('.monaco-editor, .xterm')) return null

  if (isEditableTarget(element)) {
    const editable = element.closest<HTMLElement>(
      'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'
    )
    if (!editable) return null
    if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
      const isPassword = editable instanceof HTMLInputElement && editable.type === 'password'
      const writable = !editable.readOnly && !editable.disabled
      const hasSelection = (editable.selectionStart ?? 0) !== (editable.selectionEnd ?? 0)
      return {
        kind: 'editable',
        x: event.clientX,
        y: event.clientY,
        target: editable,
        canCut: writable && !isPassword && hasSelection,
        canCopy: !isPassword && hasSelection,
        canPaste: writable,
        canSelectAll: editable.value.length > 0,
      }
    }
    const selected = window.getSelection()?.toString() ?? ''
    return {
      kind: 'editable',
      x: event.clientX,
      y: event.clientY,
      target: editable,
      canCut: selected.length > 0,
      canCopy: selected.length > 0,
      canPaste: true,
      canSelectAll: (editable.textContent?.length ?? 0) > 0,
    }
  }

  const selection = window.getSelection()
  const text = selection && !selection.isCollapsed ? selection.toString() : ''
  if (!text) return null
  return { kind: 'selection', x: event.clientX, y: event.clientY, text }
}

export function EditContextMenu() {
  const { t } = useTranslation()
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }

    document.addEventListener(
      'contextmenu',
      (event) => {
        if (event.defaultPrevented) {
          setMenu(null)
          return
        }
        const next = resolveMenuState(event)
        if (!next) {
          setMenu(null)
          return
        }
        event.preventDefault()
        setPosition({ left: next.x, top: next.y })
        setMenu(next)
      },
      options
    )

    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!menu) return
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const close = () => setMenu(null)

    document.addEventListener(
      'pointerdown',
      (event) => {
        if (menuRef.current?.contains(event.target as Node)) return
        close()
      },
      { capture: true, signal: controller.signal }
    )
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          close()
        }
      },
      { capture: true, signal: controller.signal }
    )
    window.addEventListener('scroll', close, { capture: true, signal: controller.signal })
    window.addEventListener('resize', close, options)
    window.addEventListener('blur', close, options)

    return () => controller.abort()
  }, [menu])

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const left = Math.max(VIEWPORT_MARGIN, Math.min(menu.x, window.innerWidth - rect.width - VIEWPORT_MARGIN))
    const top = Math.max(VIEWPORT_MARGIN, Math.min(menu.y, window.innerHeight - rect.height - VIEWPORT_MARGIN))
    setPosition({ left, top })
  }, [menu])

  if (!menu) return null

  const close = () => setMenu(null)

  const handleCopy = () => {
    const text = menu.kind === 'selection' ? menu.text : getSelectedEditableText(menu.target)
    close()
    if (text) void copyText(text)
  }

  const handleCut = async () => {
    if (menu.kind !== 'editable') return
    const { target } = menu
    const text = getSelectedEditableText(target)
    close()
    if (!text) return
    if (await copyText(text)) replaceSelectedText(target, '')
  }

  const handlePaste = async () => {
    if (menu.kind !== 'editable') return
    const { target } = menu
    close()
    try {
      const text = await readClipboardText()
      if (text) replaceSelectedText(target, text)
    } catch (error) {
      toastAppError(error)
    }
  }

  const handleSelectAll = () => {
    if (menu.kind !== 'editable') return
    const { target } = menu
    close()
    selectAllEditable(target)
  }

  const itemClassName =
    "flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-hidden select-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

  const shortcutClassName = 'font-hotkey ml-auto pl-4 text-xs tracking-widest text-muted-foreground'

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-slot="edit-context-menu"
      style={{ left: position?.left ?? menu.x, top: position?.top ?? menu.y }}
      onMouseDown={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
      className="pointer-events-auto fixed z-[100] min-w-40 animate-in rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 fade-in-0 zoom-in-95"
    >
      {menu.kind === 'editable' ? (
        <>
          <button
            type="button"
            role="menuitem"
            disabled={!menu.canCut}
            className={itemClassName}
            onClick={() => void handleCut()}
          >
            <Scissors />
            {t('ui.common.cut')}
            <span className={shortcutClassName}>{formatHotkeyLabel('Mod+X')}</span>
          </button>
          <button type="button" role="menuitem" disabled={!menu.canCopy} className={itemClassName} onClick={handleCopy}>
            <Copy />
            {t('ui.common.copy')}
            <span className={shortcutClassName}>{formatHotkeyLabel('Mod+C')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!menu.canPaste}
            className={itemClassName}
            onClick={() => void handlePaste()}
          >
            <ClipboardPaste />
            {t('ui.common.paste')}
            <span className={shortcutClassName}>{formatHotkeyLabel('Mod+V')}</span>
          </button>
          <div role="separator" className="-mx-1 my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            disabled={!menu.canSelectAll}
            className={itemClassName}
            onClick={handleSelectAll}
          >
            <TextSelect />
            {t('ui.common.selectAll')}
            <span className={shortcutClassName}>{formatHotkeyLabel('Mod+A')}</span>
          </button>
        </>
      ) : (
        <button type="button" role="menuitem" className={itemClassName} onClick={handleCopy}>
          <Copy />
          {t('ui.common.copy')}
          <span className={shortcutClassName}>{formatHotkeyLabel('Mod+C')}</span>
        </button>
      )}
    </div>,
    document.body
  )
}
