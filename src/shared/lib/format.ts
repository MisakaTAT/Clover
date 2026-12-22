import prettyBytes from 'pretty-bytes'

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  return prettyBytes(bytes, { binary: true, maximumFractionDigits: 2 })
}
