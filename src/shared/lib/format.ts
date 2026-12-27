import prettyBytes from 'pretty-bytes'

export const MISSING_VALUE = '—'

export function hasValue(value: string | null | undefined): value is string {
  return value != null && value.trim() !== '' && value !== MISSING_VALUE
}

export function formatValue(value: string | number | null | undefined): string {
  if (value == null || (typeof value === 'string' && !hasValue(value))) return MISSING_VALUE
  if (typeof value === 'number' && !Number.isFinite(value)) return MISSING_VALUE
  return String(value)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return MISSING_VALUE
  return prettyBytes(bytes, { binary: true, maximumFractionDigits: 2 })
}

const units = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond < 0) return MISSING_VALUE
  if (bytesPerSecond === 0) return '0 B/s'
  let value = bytesPerSecond
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}/s`
}

export type MetricUnit = '%' | 'B' | 'B/s'

export function formatMetric(value: number | null | undefined, unit: MetricUnit) {
  if (value == null || !Number.isFinite(value)) return MISSING_VALUE
  if (unit === 'B/s') return formatSpeed(value)
  if (unit === 'B') return formatBytes(value)
  return value.toFixed(1) + '%'
}
