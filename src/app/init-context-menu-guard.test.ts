import { afterEach, describe, expect, it } from 'vitest'
import { installContextMenuGuard } from '@/app/init-context-menu-guard'

afterEach(() => {
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

function dispatchContextMenu(target: EventTarget) {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

describe('installContextMenuGuard', () => {
  it('prevents the context menu on non-editable elements in production', () => {
    const target = document.createElement('div')
    installContextMenuGuard({ isProd: true, target })

    expect(dispatchContextMenu(target).defaultPrevented).toBe(true)
  })

  it('does not register a handler in development', () => {
    const target = document.createElement('div')
    installContextMenuGuard({ isProd: false, target })

    expect(dispatchContextMenu(target).defaultPrevented).toBe(false)
  })

  it('allows the context menu on editable controls but still blocks non-text inputs', () => {
    const root = document.createElement('div')
    const textInput = document.createElement('input')
    textInput.type = 'text'
    const textarea = document.createElement('textarea')
    const contentEditable = document.createElement('div')
    contentEditable.setAttribute('contenteditable', 'true')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    root.append(textInput, textarea, contentEditable, checkbox)

    installContextMenuGuard({ isProd: true, target: root })

    expect(dispatchContextMenu(textInput).defaultPrevented).toBe(false)
    expect(dispatchContextMenu(textarea).defaultPrevented).toBe(false)
    expect(dispatchContextMenu(contentEditable).defaultPrevented).toBe(false)
    expect(dispatchContextMenu(checkbox).defaultPrevented).toBe(true)
  })

  it('allows the context menu inside selectable text regions unless overridden by select-none', () => {
    const root = document.createElement('div')
    const selectable = document.createElement('pre')
    selectable.className = 'select-text'
    const code = document.createElement('code')
    const nestedUnselectable = document.createElement('span')
    nestedUnselectable.className = 'select-none'
    selectable.append(code, nestedUnselectable)
    const selectAll = document.createElement('span')
    selectAll.className = 'select-all'
    root.append(selectable, selectAll)

    installContextMenuGuard({ isProd: true, target: root })

    expect(dispatchContextMenu(code).defaultPrevented).toBe(false)
    expect(dispatchContextMenu(selectAll).defaultPrevented).toBe(false)
    expect(dispatchContextMenu(nestedUnselectable).defaultPrevented).toBe(true)
  })

  it('allows the context menu when a non-empty text selection is active', () => {
    const root = document.createElement('div')
    const paragraph = document.createElement('p')
    paragraph.textContent = 'Selectable error detail'
    root.append(paragraph)
    document.body.append(root)

    installContextMenuGuard({ isProd: true, target: root })

    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)

    expect(dispatchContextMenu(paragraph).defaultPrevented).toBe(false)
  })
})
