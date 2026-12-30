import { ForwardSpeedsContext } from '@/features/port-forward/model/forward-traffic-context'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { openUrl } from '@tauri-apps/plugin-opener'
import { expect, it, vi } from 'vitest'
import i18n from '@/app/i18n'
import { groupForwards } from '@/features/port-forward/model/forward-state'
import { ForwardGroup } from '@/features/port-forward/ui/forward-group'
import { formatBytes } from '@/shared/lib/format'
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
    target_kind: 'container',
    remote_host: null,
    container_id: 'abc',
    container_name: 'grafana',
    container_port: 3000,
    local_port: 0,
    active_connections: 0,
    tx_total_bytes: 0,
    rx_total_bytes: 0,
    bound_port: 57420,
    bind_address: '127.0.0.1',
    auto_start: false,
    target: null,
    status: 'reconnecting',
    last_error: {
      at_ms: at,
      error: { code: 'port_forward.remote_unreachable', kind: 'unavailable', params: {}, detail, retryable: true },
    },
  }
  const render = (row: PortForward) =>
    act(async () => {
      root.render(
        <ForwardSpeedsContext value={new Map([[row.id, { ...row, tx: null, rx: null, at }]])}>
          <ForwardGroup group={groupForwards([row], [])[0]} controls={controls} collapsed={false} onToggle={vi.fn()} />
        </ForwardSpeedsContext>
      )
    })
  try {
    await render(rule)
    expect(node.textContent).toContain(i18n.t('ui.portForward.reconnecting'))
    const address = '127.0.0.1:57420'
    const localButton = () => Array.from(node.querySelectorAll('button')).find((b) => b.textContent === address)
    act(() => localButton()!.click())
    expect(openUrl).toHaveBeenCalledWith('http://' + address)
    expect(node.querySelector('dl')).toBeNull()
    const panel = node.querySelector('details')!
    const summary = panel.querySelector('summary')!
    expect(panel.open).toBe(false)
    expect(summary.textContent).toContain(i18n.t('ui.portForward.failureInfo'))
    const message = i18n.t('backend.errors.port_forward.remote_unreachable.message')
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
    expect(node.textContent).toContain(i18n.t('ui.portForward.statusListening'))
    expect(node.querySelector('details')).toBeNull()
    expect(node.querySelector('dl')).not.toBeNull()
    expect(openUrl).toHaveBeenCalledTimes(1)
    await render({ ...rule, status: 'stopped', last_error: null, bound_port: null, local_port: 57420 })
    expect(localButton()).toBeUndefined()
    await render({
      ...rule,
      target_kind: 'custom',
      remote_host: 'db.lan',
      container_name: '',
      container_id: '',
      status: 'listening',
      last_error: null,
      tx_total_bytes: 4096,
      rx_total_bytes: 2048,
      active_connections: 4,
    })
    expect(node.textContent).toContain('db.lan:3000')
    expect(node.textContent).toContain(formatBytes(4096))
    expect(node.textContent).toContain(formatBytes(2048))
    expect(node.textContent).toContain(i18n.t('ui.portForward.activeConnections') + ' 4')
  } finally {
    act(() => root.unmount())
    node.remove()
    vi.unstubAllGlobals()
  }
})
