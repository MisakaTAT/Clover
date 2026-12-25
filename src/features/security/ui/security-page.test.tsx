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
    expect(detail).not.toHaveBeenCalled()
    // Docker can run a manual scan, but Safe-Pull needs a matching report on a Docker-only host.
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
    const protection = node.querySelector<HTMLElement>('[role="switch"]')!
    expect(node.querySelector('input[type="number"]')).toBeNull()
    act(() => protection.click())
    expect(node.textContent).toContain(i18n.t('ui.security.prepareReport'))
    expect(node.querySelectorAll('input[type="number"]')).toHaveLength(1)
    act(() =>
      Array.from(node.querySelectorAll<HTMLButtonElement>('form button'))
        .find((b) => b.textContent === i18n.t('ui.common.cancel'))!
        .click()
    )
    expect(protection.getAttribute('aria-checked')).toBe('false')
    expect(save).not.toHaveBeenCalled()
    act(() => protection.click())
    await act(async () => node.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
    expect(save).toHaveBeenCalledWith('dev', expect.objectContaining({ safe_pull_enabled: true, max_high: null }))
    await act(async () =>
      Array.from(node.querySelectorAll('button'))
        .find((b) => b.textContent === i18n.t('ui.security.view'))!
        .click()
    )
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
