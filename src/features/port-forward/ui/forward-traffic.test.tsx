import { ForwardSpeedsContext } from '@/features/port-forward/model/forward-traffic-context'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import type { ForwardReading } from '@/features/port-forward/api/use-port-forwards'
import { ForwardTraffic } from '@/features/port-forward/ui/forward-traffic'
import { formatBytes } from '@/shared/lib/format'

it('morphs from inline sparkline to expanded chart with aggregated totals and no duplicate heading', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const at = Date.now()
  const speeds = new Map<string, ForwardReading>([
    [
      'r1',
      {
        id: 'r1',
        active_connections: 2,
        tx_total_bytes: 2048,
        rx_total_bytes: 4096,
        tx: 512,
        rx: 1024,
        at,
      },
    ],
    [
      'r2',
      {
        id: 'r2',
        active_connections: 3,
        tx_total_bytes: 1024,
        rx_total_bytes: 2048,
        tx: 256,
        rx: 512,
        at,
      },
    ],
  ])

  try {
    await act(async () => {
      root.render(
        <ForwardSpeedsContext value={speeds}>
          <ForwardTraffic active={[{ id: 'r1' }, { id: 'r2' }]} />
        </ForwardSpeedsContext>
      )
    })
    const trigger = node.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    const sparkline = node.querySelector('[data-slot="traffic-sparkline"]')!
    const summary = node.querySelector('[data-slot="traffic-summary"]')!
    const panel = node.querySelector('[data-slot="traffic-panel"]')!

    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(sparkline.className).toContain('opacity-100')
    expect(summary.getAttribute('aria-hidden')).toBe('true')
    expect(panel.getAttribute('aria-hidden')).toBe('true')
    expect(panel.className).toContain('grid-rows-[0fr]')

    await act(async () => {
      trigger.click()
    })

    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(sparkline.className).toContain('opacity-0')
    expect(summary.getAttribute('aria-hidden')).toBe('false')
    expect(panel.getAttribute('aria-hidden')).toBe('false')
    expect(panel.className).toContain('grid-rows-[1fr]')
    expect(summary.textContent).toContain(i18n.t('ui.portForward.activeConnections') + ' 5')
    expect(summary.textContent).toContain(formatBytes(3072))
    expect(summary.textContent).toContain(formatBytes(6144))
    expect(node.querySelector('[data-slot="chart"]')).not.toBeNull()
    // Header title is not duplicated inside the expanded chart panel.
    const trafficLabel = i18n.t('ui.portForward.traffic')
    expect(node.textContent?.split(trafficLabel).length).toBe(2)

    const chart = panel.querySelector('[data-slot="chart"]')
    const toggle = () => act(async () => trigger.click())
    let cancelTransition!: () => void
    let finishTransition!: () => void
    const interrupted = new Promise<void>((_, reject) => {
      cancelTransition = () => reject(new DOMException('Cancelled', 'AbortError'))
    })
    const collapse = new Promise<void>((resolve) => {
      finishTransition = resolve
    })
    panel.getAnimations = vi
      .fn()
      .mockReturnValueOnce([{ finished: interrupted }])
      .mockReturnValueOnce([{ finished: collapse }])
      .mockReturnValue([])

    await toggle()
    expect(panel.getAttribute('aria-hidden')).toBe('true')
    expect(panel.querySelector('[data-slot="chart"]')).toBe(chart)
    await toggle()
    await act(async () => cancelTransition())
    expect(panel.querySelector('[data-slot="chart"]')).toBe(chart)

    await toggle()
    expect(panel.querySelector('[data-slot="chart"]')).toBe(chart)
    await act(async () => finishTransition())
    expect(panel.querySelector('[data-slot="chart"]')).toBeNull()

    // With reduced motion the panel has no CSS transitions.
    await toggle()
    await toggle()
    expect(panel.querySelector('[data-slot="chart"]')).toBeNull()
  } finally {
    act(() => root.unmount())
    node.remove()
    vi.unstubAllGlobals()
  }
})
