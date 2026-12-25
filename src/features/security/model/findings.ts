import { OctagonAlert, TriangleAlert, CircleAlert, Info } from 'lucide-react'
import type { VulnerabilityFinding, VulnerabilitySeverity } from '@/types/app-bindings'

export const levels = ['critical', 'high', 'medium', 'low', 'unknown'] as const
export type SeverityFilter = VulnerabilitySeverity | 'all'

export const severities = [
  ['critical', 'danger', OctagonAlert],
  ['high', 'warning', TriangleAlert],
  ['medium', 'info', CircleAlert],
  ['low', 'default', Info],
] as const

export const labels = {
  all: 'ui.security.all',
  critical: 'ui.security.critical',
  high: 'ui.security.high',
  medium: 'ui.security.medium',
  low: 'ui.security.low',
  unknown: 'ui.security.unknown',
} as const
export const tones = { critical: 'danger', high: 'warning', medium: 'pending', low: 'info', unknown: 'muted' } as const
export const colors = {
  critical: 'bg-red-500/15 text-red-700 dark:text-red-300',
  high: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  unknown: 'bg-muted text-muted-foreground',
}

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
