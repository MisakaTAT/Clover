import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { TagFilterBar } from '@/features/appstore/ui/tag-filter-bar'

it('keeps popular tags inline and lets the popover toggle less common filters', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const toggle = vi.fn()
  const tags: [string, number][] = [
    ['Web', 8],
    ['Tools', 6],
    ['Storage', 4],
    ['Mail', 2],
  ]
  try {
    act(() => root.render(<TagFilterBar tags={tags} selected={new Set(['Mail'])} onToggle={toggle} />))
    expect(host.querySelectorAll('[aria-pressed]')).toHaveLength(3)
    expect(host.textContent).not.toContain('Mail')
    const more = host.querySelector<HTMLButtonElement>('[aria-haspopup]')!
    expect(more.textContent).toContain(i18n.t('ui.appStore.moreTags'))
    await act(async () => more.click())
    const mail = document.querySelector<HTMLButtonElement>('[data-slot=popover-content] button[title=Mail]')!
    expect(mail.getAttribute('aria-pressed')).toBe('true')
    await act(async () => mail.click())
    expect(toggle).toHaveBeenCalledWith('Mail')
    expect(host.querySelectorAll('[aria-pressed]')).toHaveLength(3)
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
