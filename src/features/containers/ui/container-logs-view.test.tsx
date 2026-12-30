import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import * as logs from '@/features/containers/api/use-container-logs'
import { ContainerLogsView } from '@/features/containers/ui/container-logs-view'

it('measures wrapped logs, follows appends only at the bottom and jumps to search matches', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const line = (id: number, stream = 'stdout') => ({ id, stream, line: id === 12 ? 'needle' : 'line ' + id })
  let lines = Array.from({ length: 80 }, (_, index) => line(index))
  vi.spyOn(logs, 'useContainerLogs').mockImplementation(() => ({
    lines,
    status: 'live',
    truncated: false,
    clear: vi.fn(),
  }))
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100)
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset.index === '79' ? 60 : 20
  })
  const render = () =>
    act(async () => root.render(<ContainerLogsView active envId="dev" containerId="c" containerName="web" />))
  try {
    await render()
    const viewport = node.querySelector<HTMLElement>('[data-index]')!.parentElement!.parentElement!
    const sizer = viewport.firstElementChild as HTMLElement
    Object.defineProperties(viewport, {
      scrollHeight: { get: () => Number.parseInt(sizer.style.height) },
      scrollTo: {
        value: ({ top }: ScrollToOptions) => {
          viewport.scrollTop = top!
        },
      },
    })
    const scroll = async (offset: number) =>
      act(async () => {
        viewport.scrollTop = offset
        viewport.dispatchEvent(new Event('scroll'))
      })
    await act(async () =>
      node.querySelector<HTMLButtonElement>('button[title="' + i18n.t('ui.logs.startFollow') + '"]')!.click()
    )
    await scroll(viewport.scrollTop)
    expect(viewport.scrollHeight).toBe(80 * 20 + 40)
    expect(viewport.scrollTop).toBe(viewport.scrollHeight - 100)
    lines = [...lines, line(80, 'stderr')]
    await render()
    expect(viewport.scrollTop).toBe(viewport.scrollHeight - 100)
    expect(viewport.querySelector('[data-index="79"][title="stdout"]')?.textContent).toBe('line 79')
    expect(viewport.querySelector('[data-index="80"][title="stderr"]')?.textContent).toBe('line 80')
    await scroll(400)
    lines = [...lines, line(81)]
    await render()
    expect(viewport.scrollTop).toBe(400)
    const search = node.querySelector('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'needle')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await scroll(viewport.scrollTop)
    expect(viewport.querySelector('mark')?.textContent).toBe('needle')
  } finally {
    act(() => root.unmount())
    node.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
