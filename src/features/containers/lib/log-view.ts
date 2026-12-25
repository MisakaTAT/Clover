import type { ContainerLogLine, ContainerLogsQuery } from '@/types/app-bindings'

export type StreamFilter = 'all' | 'stdout' | 'stderr'
export function logQuery(
  tail: number,
  timestamps: boolean,
  stream: StreamFilter,
  seconds: number,
  now = Date.now()
): ContainerLogsQuery {
  return {
    tail,
    timestamps,
    stdout: stream !== 'stderr',
    stderr: stream !== 'stdout',
    since: seconds ? Math.floor(now / 1000) - seconds : null,
    until: null,
  }
}

export function filterLogs<T extends ContainerLogLine>(lines: T[], stream: StreamFilter) {
  return stream === 'all' ? lines : lines.filter((line) => line.stream === stream)
}

// Budget in UTF-16 code units, including rendered ANSI markup. Keep the most recent output.
const maxLineUnits = 32 * 1024
const maxHistoryUnits = 2 * 1024 * 1024
export const maxLogLines = 5000

export function limitLogLine(line: string) {
  if (line.length <= maxLineUnits) return line
  let start = line.length - maxLineUnits + 1
  const first = line.charCodeAt(start)
  if (first >= 0xdc00 && first <= 0xdfff) start++
  return '…' + line.slice(start)
}

export function logHistory<T extends { line: string; html?: string }>() {
  const lines: T[] = []
  let units = 0
  const size = (item: T) => item.line.length + (item.html?.length ?? 0)
  return {
    append(item: T) {
      lines.push(item)
      units += size(item)
      while (lines.length > maxLogLines || units > maxHistoryUnits) units -= size(lines.shift()!)
    },
    snapshot: () => lines.slice(),
  }
}

export function logAssembler() {
  const buffers = { stdout: '', stderr: '' }
  return {
    push(channel: string, chunk: string) {
      const stream = channel === 'stderr' ? 'stderr' : 'stdout'
      const parts = (buffers[stream] + chunk).split('\n')
      buffers[stream] = limitLogLine(parts.pop() ?? '')
      return parts.map((line) => ({ stream, line: line.replace(/\r$/, '') }))
    },
    finish() {
      return Object.entries(buffers)
        .filter(([, line]) => line.length)
        .map(([stream, line]) => ({ stream, line }))
    },
  }
}
