import { AppSettingsProvider } from '@/app/settings-provider'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '@/shared/api/query-client'
import { openFilter } from '@/shared/components/__tests__/filter-select-helpers'
import { commands } from '@/types/app-bindings'
import i18n from '@/app/i18n'
import { environmentPath, parseEnvironmentPath } from '@/shared/lib/app-router'
import { SecurityPage } from '@/features/security/ui/security-page'
import { useLatestSecurityScans } from '@/features/security/ui/use-reports'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('routes to Security inside the selected environment', () => {
  expect(parseEnvironmentPath(environmentPath('a/b', 'security'))).toEqual({ envId: 'a/b', section: 'security' })
})

const flush = async () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

it('loads image reports beyond the first 100 and stops paging when the view closes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const client = createQueryClient()
  const root = createRoot(document.createElement('div'))
  const reports = Array.from({ length: 201 }, (_, index) => ({
    id: String(index),
    environment_id: 'dev',
    image_ref: 'app:' + index,
    image_digest: 'sha256:' + index,
    scanner: 'trivy',
    status: 'completed',
    critical_count: 0,
    high_count: 0,
    medium_count: 0,
    low_count: 0,
    unknown_count: 0,
    scanned_at: '2026-01-01',
  }))
  const list = vi.spyOn(commands, 'listVulnerabilityScans').mockImplementation(async (_, query) => {
    const offset = query.offset ?? 0
    return { items: reports.slice(offset, offset + (query.limit ?? 50)), total: reports.length }
  })
  function Probe({ env }: { env: string }) {
    useLatestSecurityScans(env)
    return null
  }
  const mount = (env: string) =>
    root.render(
      <QueryClientProvider client={client}>
        <Probe env={env} />
      </QueryClientProvider>
    )
  try {
    await act(async () => mount('dev'))
    await flush()
    expect(list.mock.calls.map(([, query]) => query.offset)).toEqual([0, 100, 200])
    expect(client.getQueryCache().getAll()[0].state.data).toEqual({ items: reports, total: 201 })
    let resolve!: () => void
    list.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = () => done({ items: reports.slice(0, 100), total: 201 })
        })
    )
    act(() => mount('other'))
    act(() => root.render(null))
    await act(async () => resolve())
    expect(list).toHaveBeenCalledTimes(4)
  } finally {
    act(() => root.unmount())
    client.clear()
  }
})

it('saves policy settings, loads a report on demand and filters findings', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() })
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = createQueryClient()
  const policy = {
    environment_id: 'dev',
    safe_pull_enabled: false,
    block_severity: 'critical',
    max_critical: 0,
    max_high: null,
    ignore_unfixed: false,
    preferred_scanner: 'auto',
    updated_at: '2026-01-01',
  }
  vi.spyOn(commands, 'getSecurityPolicy').mockResolvedValue(policy)
  const save = vi.spyOn(commands, 'updateSecurityPolicy').mockResolvedValue({ ...policy, safe_pull_enabled: true })
  vi.spyOn(commands, 'scannerAvailability').mockResolvedValue({
    trivy_cli: false,
    grype_cli: false,
    docker_fallback: true,
    active_scanner: 'docker-trivy',
  })
  vi.spyOn(commands, 'getVulnerabilityScanOverview').mockResolvedValue({
    image_count: 1,
    critical_count: 1,
    high_count: 0,
    medium_count: 0,
    low_count: 0,
    unknown_count: 0,
  })
  vi.spyOn(commands, 'listImages').mockResolvedValue([])
  const summary = {
    id: 'record',
    environment_id: 'dev',
    image_ref: 'app:latest',
    image_digest: 'sha256:abcd',
    scanner: 'trivy',
    status: 'completed',
    critical_count: 1,
    high_count: 0,
    medium_count: 0,
    low_count: 0,
    unknown_count: 0,
    scanned_at: '2026-01-01',
    error_detail: null,
  }
  const list = vi.spyOn(commands, 'listVulnerabilityScans').mockResolvedValue({ items: [summary], total: 51 })
  const detail = vi.spyOn(commands, 'getVulnerabilityScanDetail').mockResolvedValue({
    summary,
    findings: [
      {
        cve_id: 'CVE-2026-0001',
        package_name: 'testpkg',
        installed_version: '1',
        fixed_version: null,
        severity: 'critical',
        title: 'Example',
        target: null,
        primary_url: null,
      },
    ],
  })
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <AppSettingsProvider>
            <SecurityPage envId="dev" />
          </AppSettingsProvider>
        </QueryClientProvider>
      )
    )
    await flush()
    expect(node.textContent).toContain('Safe-Pull')
    expect(node.textContent).toContain('app:latest')
    expect(node.querySelector('tbody')?.textContent).toContain('L 0')
    expect(node.querySelector('th[data-column="image_digest"]')).toBeTruthy()
    expect(detail).not.toHaveBeenCalled()
    expect(node.textContent).toContain('Trivy (Docker)')
    act(() => node.querySelector<HTMLElement>(`[aria-label="${i18n.t('ui.activity.next')}"]`)!.click())
    expect(list).toHaveBeenLastCalledWith('dev', expect.objectContaining({ offset: 50 }))
    act(() => {
      const search = node.querySelector<HTMLInputElement>('input[data-page-search]')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, ' app: ')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await (await openFilter(i18n.t('ui.security.status'))).choose(i18n.t('ui.security.completed'))
    const latest = node.querySelector<HTMLElement>(`[aria-label="${i18n.t('ui.security.latestPerImage')}"]`)!
    act(() => latest.click())
    expect(list).toHaveBeenLastCalledWith('dev', {
      offset: 0,
      limit: 50,
      image_ref: 'app:',
      status: 'completed',
      latest_per_image: true,
      severity: null,
    })
    await (await openFilter(i18n.t('ui.security.status'))).choose(i18n.t('ui.security.failed'))
    expect(list).toHaveBeenLastCalledWith('dev', expect.objectContaining({ status: 'failed', latest_per_image: false }))
    expect(latest.getAttribute('aria-checked')).toBe('false')
    const critical = Array.from(node.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')).find((button) =>
      button.textContent?.startsWith(i18n.t('ui.security.critical'))
    )!
    act(() => critical.click())
    expect(list).toHaveBeenLastCalledWith('dev', expect.objectContaining({ severity: 'critical', offset: 0 }))
    act(() => critical.click())
    expect(critical.getAttribute('aria-pressed')).toBe('false')
    const settings = Array.from(node.querySelectorAll('button')).find(
      (button) => button.getAttribute('aria-label') === i18n.t('ui.security.settings')
    )!
    const openSettings = async () => {
      await act(async () => settings.click())
      return document.querySelector<HTMLElement>('[role="dialog"]')!
    }
    const policyDialog = await openSettings()
    expect(policyDialog.textContent).toContain(i18n.t('ui.security.dockerHint'))
    const engines = await openFilter(i18n.t('ui.security.engine'))
    const menu = document.getElementById(engines.trigger.getAttribute('aria-controls')!)!
    expect(menu.textContent).toContain('Trivy (CLI)' + i18n.t('ui.security.notDetected'))
    expect(menu.textContent).toContain('Grype (CLI)' + i18n.t('ui.security.notDetected'))
    expect(menu.textContent).toContain('Trivy (Docker)' + i18n.t('ui.security.current'))
    await engines.choose(i18n.t('ui.security.auto'))
    const protection = policyDialog.querySelector<HTMLElement>('[role="switch"]')!
    expect(policyDialog.querySelector('input[type="number"]')).toBeNull()
    act(() => protection.click())
    expect(policyDialog.textContent).not.toContain(i18n.t('ui.security.prepareReport'))
    expect(policyDialog.querySelectorAll('input[type="number"]')).toHaveLength(1)
    await act(async () =>
      Array.from(policyDialog.querySelectorAll('button'))
        .find((b) => b.textContent === i18n.t('ui.common.cancel'))!
        .click()
    )
    expect(save).not.toHaveBeenCalled()
    const reopened = await openSettings()
    const toggle = reopened.querySelector<HTMLElement>('[role="switch"]')!
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    act(() => toggle.click())
    await act(async () => reopened.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
    await flush()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(node.textContent).toContain('Safe-Pull ' + i18n.t('ui.common.enabled'))
    expect(save).toHaveBeenCalledWith('dev', expect.objectContaining({ safe_pull_enabled: true, max_high: null }))
    const imageHeader = node.querySelector<HTMLButtonElement>('th[data-column="image_ref"] button')!
    act(() => imageHeader.click())
    expect(list).toHaveBeenLastCalledWith('dev', expect.objectContaining({ sort: { id: 'image_ref', desc: false } }))
    await flush()
    await act(async () => node.querySelector<HTMLButtonElement>('tbody button')!.click())
    await flush()
    expect(detail).toHaveBeenCalledWith('dev', 'record')
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('CVE-2026-0001')
    expect(dialog.textContent).toContain('testpkg')
    act(() => dialog.querySelector<HTMLElement>('[role="switch"]')!.click())
    expect(dialog.textContent).not.toContain('CVE-2026-0001')
  } finally {
    act(() => root.unmount())
    client.clear()
    node.remove()
  }
})
