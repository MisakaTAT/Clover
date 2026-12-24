import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { openUrl } from '@tauri-apps/plugin-opener'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { groupForwards } from '@/features/port-forward/model/forward-state'
import { ForwardGroup } from '@/features/port-forward/ui/forward-group'
import { formatNowTime } from '@/shared/lib/datetime'
import type { PortForward } from '@/types/app-bindings'

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn().mockResolvedValue(undefined) }))

it('keeps browser navigation, connection details and the latest failure independent', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const controls = { busy: false, edit: vi.fn(), run: vi.fn(), selected: new Set<string>(), toggle: vi.fn() }
  const at = Date.now()
  const detail = 'Connection refused\nRemote port 3000'
  const rule: PortForward = {
    id: 'app',
    environment_id: 'dev',
    container_id: 'abc',
    container_name: 'grafana',
    container_port: 3000,
    local_port: 0,
    bound_port: 57420,
    bind_address: '127.0.0.1',
    auto_start: false,
    target: null,
    status: 'transfer_failed',
    last_error: {
      at_ms: at,
      error: { code: 'port_forward.transfer_failed', kind: 'unavailable', params: {}, detail, retryable: true },
    },
  }
  const render = (row: PortForward) =>
    act(async () => {
      root.render(<ForwardGroup group={groupForwards([row], [])[0]} speeds={new Map()} controls={controls} />)
    })
  try {
    await render(rule)
    const address = '127.0.0.1:57420'
    const localButton = () => Array.from(node.querySelectorAll('button')).find((b) => b.textContent === address)
    act(() => localButton()!.click())
    expect(openUrl).toHaveBeenCalledWith('http://' + address)
    expect(node.querySelector('dl')).toBeNull()
    const panel = node.querySelector('details')!
    const summary = panel.querySelector('summary')!
    expect(panel.open).toBe(false)
    expect(summary.textContent).toContain(i18n.t('ui.portForward.failureInfo'))
    const message = i18n.t('backend.errors.port_forward.transfer_failed.message')
    expect(summary.textContent).toContain(message)
    summary.click()
    expect(panel.open).toBe(true)
    expect(summary.querySelector('time')?.textContent).toBe(formatNowTime(at))
    expect(panel.querySelector('pre')?.textContent).toBe(message + '\n' + detail)
    expect(node.querySelector('dl')).toBeNull()
    act(() => panel.querySelector('button')!.click())
    expect(controls.edit).toHaveBeenCalledWith(rule)
    const row = Array.from(node.querySelectorAll('button')).find((b) => b.textContent?.includes(rule.container_name))!
    act(() => row.click())
    expect(panel.open).toBe(true)
    expect(node.querySelector('dl')?.parentElement?.textContent).not.toContain(detail)
    await render({ ...rule, status: 'listening', last_error: null })
    expect(node.querySelector('details')).toBeNull()
    expect(node.querySelector('dl')).not.toBeNull()
    expect(openUrl).toHaveBeenCalledTimes(1)
    await render({ ...rule, status: 'stopped', last_error: null, bound_port: null, local_port: 57420 })
    expect(localButton()).toBeUndefined()
  } finally {
    act(() => root.unmount())
    node.remove()
    vi.unstubAllGlobals()
  }
})
