import type { VulnerabilityFinding, VulnerabilitySeverity } from '@/types/app-bindings'

export const levels = ['critical', 'high', 'medium', 'low', 'unknown'] as const
export type SeverityFilter = VulnerabilitySeverity | 'all'

export function filterFindings(
  findings: VulnerabilityFinding[],
  level: SeverityFilter,
  query: string,
  fixedOnly: boolean
) {
  const term = query.trim().toLowerCase()
  return findings
    .filter(
      (f) =>
        (level === 'all' || f.severity === level) &&
        (!fixedOnly || f.fixed_version?.trim()) &&
        (!term || f.cve_id.toLowerCase().includes(term) || f.package_name.toLowerCase().includes(term))
    )
    .sort(
      (a, b) =>
        levels.indexOf(a.severity) - levels.indexOf(b.severity) ||
        a.cve_id.localeCompare(b.cve_id) ||
        a.package_name.localeCompare(b.package_name)
    )
}

export function advisoryUrl({ cve_id, primary_url }: VulnerabilityFinding) {
  if (/^CVE-\d{4}-\d{4,}$/i.test(cve_id)) return 'https://nvd.nist.gov/vuln/detail/' + cve_id
  if (/^GHSA-[\da-z]{4}-[\da-z]{4}-[\da-z]{4}$/i.test(cve_id)) return 'https://github.com/advisories/' + cve_id
  if (!primary_url) return null
  try {
    const url = new URL(primary_url)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}
