import prettyBytes from 'pretty-bytes'

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  return prettyBytes(bytes, { binary: true, maximumFractionDigits: 2 })
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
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
  if (value == null) return '—'
  if (unit === 'B/s') return formatSpeed(value)
  if (unit === 'B') return prettyBytes(value)
  return value.toFixed(1) + '%'
}
