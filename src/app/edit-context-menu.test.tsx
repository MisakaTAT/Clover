import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { EditContextMenu } from '@/app/edit-context-menu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  window.getSelection()?.removeAllRanges()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function rightClick(target: EventTarget) {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

function menuItem(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')).find((button) =>
    button.textContent?.includes(label)
  )
}

describe('EditContextMenu', () => {
  it('supports cut, copy, paste, and select all on controlled inputs', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const readText = vi.fn().mockResolvedValue('world')
    vi.stubGlobal('navigator', { platform: navigator.platform, clipboard: { writeText, readText } })

    function Field() {
      const [value, setValue] = useState('hello there')
      return <input aria-label="Name" value={value} onChange={(e) => setValue(e.target.value)} />
    }

    act(() => {
      root.render(
        <>
          <Field />
          <EditContextMenu />
        </>
      )
    })

    const input = host.querySelector('input')!
    input.focus()
    input.setSelectionRange(6, 11)

    expect(rightClick(input).defaultPrevented).toBe(true)
    expect(menuItem(i18n.t('ui.common.cut'))?.disabled).toBe(false)
    expect(menuItem(i18n.t('ui.common.copy'))?.disabled).toBe(false)
    expect(menuItem(i18n.t('ui.common.paste'))?.disabled).toBe(false)
    expect(menuItem(i18n.t('ui.common.selectAll'))?.disabled).toBe(false)

    // Copy selected range
    await act(async () => {
      menuItem(i18n.t('ui.common.copy'))!.click()
    })
    expect(writeText).toHaveBeenCalledWith('there')
    expect(document.querySelector('[role=menu]')).toBeNull()

    // Paste replaces selected range and updates React controlled state
    rightClick(input)
    await act(async () => {
      menuItem(i18n.t('ui.common.paste'))!.click()
    })
    expect(readText).toHaveBeenCalledOnce()
    expect(input.value).toBe('hello world')

    // Select all then cut
    rightClick(input)
    act(() => {
      menuItem(i18n.t('ui.common.selectAll'))!.click()
    })
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(11)

    rightClick(input)
    await act(async () => {
      menuItem(i18n.t('ui.common.cut'))!.click()
    })
    expect(writeText).toHaveBeenLastCalledWith('hello world')
    expect(input.value).toBe('')
  })

  it('disables cut and copy on password fields and disables cut and paste on readonly fields', () => {
    act(() => {
      root.render(
        <>
          <input type="password" defaultValue="secret" />
          <input readOnly defaultValue="locked" />
          <EditContextMenu />
        </>
      )
    })

    const [password, readonly] = host.querySelectorAll('input')
    password.setSelectionRange(0, 6)
    rightClick(password)
    expect(menuItem(i18n.t('ui.common.cut'))?.disabled).toBe(true)
    expect(menuItem(i18n.t('ui.common.copy'))?.disabled).toBe(true)
    expect(menuItem(i18n.t('ui.common.paste'))?.disabled).toBe(false)

    readonly.setSelectionRange(0, 6)
    rightClick(readonly)
    expect(menuItem(i18n.t('ui.common.cut'))?.disabled).toBe(true)
    expect(menuItem(i18n.t('ui.common.paste'))?.disabled).toBe(true)
    expect(menuItem(i18n.t('ui.common.copy'))?.disabled).toBe(false)
  })

  it('shows only Copy when right-clicking selected text, and ignores unselected text or already-handled menus', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { platform: navigator.platform, clipboard: { writeText } })

    act(() => {
      root.render(
        <>
          <p className="select-text">container-id-1234</p>
          <div className="custom-menu" onContextMenu={(e) => e.preventDefault()}>
            custom
          </div>
          <EditContextMenu />
        </>
      )
    })

    const p = host.querySelector('p')!
    expect(rightClick(p).defaultPrevented).toBe(false)
    expect(document.querySelector('[role=menu]')).toBeNull()

    const range = document.createRange()
    range.selectNodeContents(p)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)

    expect(rightClick(p).defaultPrevented).toBe(true)
    expect(document.querySelectorAll('[role=menuitem]')).toHaveLength(1)
    await act(async () => {
      menuItem(i18n.t('ui.common.copy'))!.click()
    })
    expect(writeText).toHaveBeenCalledWith('container-id-1234')

    // Component with its own context menu should not trigger EditContextMenu
    const custom = host.querySelector('.custom-menu')!
    rightClick(custom)
    expect(document.querySelector('[role=menu]')).toBeNull()
  })
})
