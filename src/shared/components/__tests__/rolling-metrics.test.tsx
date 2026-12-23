import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { AreaChart, YAxis } from 'recharts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RollingMetrics } from '@/shared/components/rolling-metrics'

describe.each([false, true])('rolling area chart with visible time axis: %s', (showAxes) => {
  const series = [{ dataKey: 'value', name: 'v', stroke: 'blue' }] as const
  const node = document.createElement('div')
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    root = createRoot(node)
  })

  function render(times: number[], values?: (number | null)[]) {
    const data = times.map((sampled_at, i) => ({ sampled_at, value: values ? values[i] : 50 }))
    return act(async () =>
      root.render(
        <AreaChart
          width={610}
          height={showAxes ? 224 : 200}
          data={data}
          margin={{ left: 5, right: 5, top: 0, bottom: 0 }}
        >
          <YAxis hide domain={[0, 100]} />
          <RollingMetrics samples={data} series={series} showAxes={showAxes} />
        </AreaChart>
      )
    )
  }

  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  })

  function trackMotion() {
    const layer = node.querySelector<SVGGElement>('g[clip-path] > g')!
    const animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: undefined as (() => void) | undefined }))
    Object.defineProperty(layer, 'animate', { value: animate })
    const finish = () => act(async () => animate.mock.results[animate.mock.results.length - 1].value.onfinish())
    return { layer, animate, finish }
  }

  const extension = () => node.querySelector('line[stroke="blue"]')
  function expectBaseline(left: number, right: number, firstY = 200) {
    const line = extension()!
    const end = firstY === 200 ? right : right - 12
    for (const [key, value] of Object.entries({ x1: left, x2: end, y1: 200, y2: 200 })) {
      expect(Number(line.getAttribute(key))).toBeCloseTo(value)
    }
    const rise = line.parentElement!.querySelector('path[stroke="blue"]')
    if (firstY === 200) expect(rise).toBeNull()
    else expect(rise?.getAttribute('d')).toMatch(new RegExp(right + ',' + firstY + '$'))
  }

  function expectCurve(left: number, right: number) {
    const path = node.querySelector('.recharts-area-curve')!.getAttribute('d')!
    const coordinates = path.slice(1).split(/[LC,]/).map(Number)
    expect(coordinates[0]).toBeCloseTo(left)
    expect(coordinates[coordinates.length - 2]).toBeCloseTo(right)
  }

  const full = Array.from({ length: 31 }, (_, i) => 100 + 2 * i)

  it('keeps unsampled time at the bottom and rolls real readings in from the right', async () => {
    await render([])
    expectBaseline(5, 605)
    expect(node.textContent).not.toMatch(/\d\d:\d\d:\d\d/)
    await render([100], [null])
    expectBaseline(5, 605)
    await render([100, 102], [null, 25])
    expectBaseline(5, 605, 150)
    await render([100], [0])
    expectBaseline(5, 605, 200)
    await render([100])
    expectBaseline(5, 605, 100)
    expect(node.querySelector('circle')).toBeNull()
    expect(!!node.querySelector('.recharts-xAxis')).toBe(showAxes)

    const { animate, finish } = trackMotion()
    await render([100, 102], [50, 75])
    expect(animate).toHaveBeenCalledWith(
      [{ transform: 'translateX(20px)' }, { transform: 'translateX(0px)' }],
      expect.objectContaining({ duration: 560 })
    )
    expectBaseline(-15, 585, 100)
    expectCurve(585, 605)
    await finish()
    expectBaseline(5, 585, 100)
    await render(full)
    await finish()
    expect(extension()).toBeNull()
    expectCurve(5, 605)
  })

  it('keeps the crossing segment through uneven intervals and cancels on reset', async () => {
    await render(full)
    const { layer, animate, finish } = trackMotion()
    await render([...full.slice(1), 162])
    // A clip inside the moving layer cuts off the incoming segment before it can slide in.
    expect(layer.querySelector('[clip-path]')).toBeNull()
    expectCurve(-15, 605)
    await finish()
    expectCurve(5, 605)
    await render([...full.slice(3), 162, 165])
    expect(animate).toHaveBeenLastCalledWith(
      [{ transform: 'translateX(30px)' }, { transform: 'translateX(0px)' }],
      expect.anything()
    )
    expectCurve(-25, 605)
    await finish()
    // The left edge at 105 falls between 104 and 106.
    expectCurve(-5, 605)
    await render([...full.slice(5), 162, 165, 167, 169])
    expect(animate).toHaveBeenLastCalledWith(
      [{ transform: 'translateX(40px)' }, { transform: 'translateX(0px)' }],
      expect.anything()
    )
    await render([200])
    expect(animate.mock.results[2].value.cancel).toHaveBeenCalled()
    expectBaseline(5, 605, 100)
  })

  it('settles immediately with reduced motion', async () => {
    await render(full)
    const { animate } = trackMotion()
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    await render([...full.slice(1), 162])
    expect(animate).not.toHaveBeenCalled()
    expectCurve(5, 605)
  })
})
