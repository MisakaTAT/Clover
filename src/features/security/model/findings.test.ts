import { expect, it } from 'vitest'
import { advisoryUrl, filterFindings } from '@/features/security/model/findings'
import type { VulnerabilityFinding } from '@/types/app-bindings'

const base: VulnerabilityFinding = {
  cve_id: 'CVE-2026-0002',
  package_name: 'LibTest',
  severity: 'low',
  installed_version: '1',
  fixed_version: null,
  title: null,
  primary_url: null,
  target: null,
}
const critical: VulnerabilityFinding = { ...base, cve_id: 'CVE-2026-0001', severity: 'critical', fixed_version: '2' }
const high: VulnerabilityFinding = { ...base, package_name: 'demo', severity: 'high', fixed_version: ' ' }
it('combines severity, case-insensitive search and available fixes without mutating history', () => {
  const list = [base, critical, high]
  expect(filterFindings(list, 'all', '', false)).toEqual([critical, high, base])
  expect(list[0]).toBe(base)
  expect(filterFindings(list, 'all', '  libTEST ', false)).toEqual([critical, base])
  expect(filterFindings(list, 'high', 'cve-2026-0002', false)).toEqual([high])
  expect(filterFindings(list, 'all', '', true)).toEqual([critical])
  expect(filterFindings(list, 'low', 'demo', false)).toEqual([])
})
it('does not pass arbitrary URL schemes to the platform opener', () => {
  expect(advisoryUrl(base)).toBe('https://nvd.nist.gov/vuln/detail/CVE-2026-0002')
  expect(advisoryUrl({ ...base, cve_id: 'example', primary_url: 'file:///example' })).toBeNull()
  expect(advisoryUrl({ ...base, cve_id: 'example', primary_url: 'https://example.org/info' })).toBe(
    'https://example.org/info'
  )
})
