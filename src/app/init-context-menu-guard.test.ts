import { afterEach, describe, expect, it } from 'vitest'
import { installContextMenuGuard, installSelectionGuard } from '@/app/init-context-menu-guard'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

function dispatchContextMenu(target: EventTarget) {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function dispatchSelectStart(target: EventTarget) {
  const event = new Event('selectstart', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function dispatchPointerDown(target: EventTarget, button = 0) {
  const event = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button })
  target.dispatchEvent(event)
  return event
}

function dispatchKeyDown(target: EventTarget, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

describe('installContextMenuGuard', () => {
  it('prevents the native context menu everywhere in production', () => {
    const root = document.createElement('div')
    const plain = document.createElement('div')
    const input = document.createElement('input')
    input.type = 'text'
    const selectable = document.createElement('pre')
    selectable.className = 'select-text'
    root.append(plain, input, selectable)

    cleanups.push(installContextMenuGuard({ isProd: true, target: root }))

    expect(dispatchContextMenu(plain).defaultPrevented).toBe(true)
    expect(dispatchContextMenu(input).defaultPrevented).toBe(true)
    expect(dispatchContextMenu(selectable).defaultPrevented).toBe(true)
  })

  it('does not register a handler in development', () => {
    const target = document.createElement('div')
    cleanups.push(installContextMenuGuard({ isProd: false, target }))

    expect(dispatchContextMenu(target).defaultPrevented).toBe(false)
  })
})

describe('installSelectionGuard', () => {
  it('blocks selectstart outside selectable, editable, and native editor regions', () => {
    const root = document.createElement('div')
    const plain = document.createElement('span')
    const selectable = document.createElement('pre')
    selectable.className = 'select-text'
    const code = document.createElement('code')
    const nestedNone = document.createElement('span')
    nestedNone.className = 'select-none'
    selectable.append(code, nestedNone)
    const input = document.createElement('input')
    input.type = 'text'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    const monaco = document.createElement('div')
    monaco.className = 'monaco-editor'
    const xterm = document.createElement('div')
    xterm.className = 'xterm'
    root.append(plain, selectable, input, checkbox, monaco, xterm)
    document.body.append(root)

    cleanups.push(installSelectionGuard({ target: root }))

    expect(dispatchSelectStart(plain).defaultPrevented).toBe(true)
    expect(dispatchSelectStart(checkbox).defaultPrevented).toBe(true)
    expect(dispatchSelectStart(nestedNone).defaultPrevented).toBe(true)
    expect(dispatchSelectStart(code).defaultPrevented).toBe(false)
    expect(dispatchSelectStart(input).defaultPrevented).toBe(false)
    expect(dispatchSelectStart(monaco).defaultPrevented).toBe(false)
    expect(dispatchSelectStart(xterm).defaultPrevented).toBe(false)
  })

  it('clears stale selections on primary click outside selectable regions, but preserves right-click', () => {
    const root = document.createElement('div')
    const selectable = document.createElement('span')
    selectable.className = 'select-all'
    selectable.textContent = 'abc123456789'
    const plain = document.createElement('div')
    plain.textContent = 'Sidebar item'
    root.append(selectable, plain)
    document.body.append(root)

    cleanups.push(installSelectionGuard({ target: root }))

    const range = document.createRange()
    range.selectNodeContents(selectable)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)

    dispatchPointerDown(plain, 2)
    expect(selection.isCollapsed).toBe(false)

    dispatchPointerDown(selectable, 0)
    expect(selection.isCollapsed).toBe(false)

    dispatchPointerDown(plain, 0)
    expect(selection.isCollapsed).toBe(true)
  })

  it('blocks Ctrl/Cmd+A outside editable controls and native editors, while respecting IME composition', () => {
    const root = document.createElement('div')
    const plain = document.createElement('div')
    const input = document.createElement('input')
    input.type = 'text'
    const monaco = document.createElement('div')
    monaco.className = 'monaco-editor'
    const xterm = document.createElement('div')
    xterm.className = 'xterm'
    root.append(plain, input, monaco, xterm)
    document.body.append(root)

    cleanups.push(installSelectionGuard({ target: root }))

    expect(dispatchKeyDown(plain, { key: 'a', ctrlKey: true }).defaultPrevented).toBe(true)
    expect(dispatchKeyDown(plain, { key: 'A', metaKey: true }).defaultPrevented).toBe(true)
    expect(dispatchKeyDown(plain, { key: 'a', ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false)
    expect(dispatchKeyDown(input, { key: 'a', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(dispatchKeyDown(monaco, { key: 'a', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(dispatchKeyDown(xterm, { key: 'a', ctrlKey: true }).defaultPrevented).toBe(false)
  })
})
