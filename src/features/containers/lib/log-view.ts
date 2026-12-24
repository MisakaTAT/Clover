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

type LogPart = { value: string; selected?: boolean }

// Rows are immutable and retain their identity when the rolling window drops its oldest lines.
export function createLogSearch(keyword: string, regex: boolean) {
  const counts = new WeakMap<ContainerLogLine, number>()
  let pattern: RegExp | undefined
  try {
    if (keyword) pattern = new RegExp(regex ? keyword : keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  } catch {
    // An incomplete regular expression is a normal state while typing.
  }
  return (lines: ContainerLogLine[]) => {
    const offsets = new Uint32Array(pattern ? lines.length + 1 : 0)
    let total = 0
    if (pattern) {
      for (const [row, item] of lines.entries()) {
        let count = counts.get(item)
        if (count === undefined) {
          count = 0
          for (const match of item.line.matchAll(pattern)) if (match[0]) count++
          counts.set(item, count)
        }
        total += count
        offsets[row + 1] = total
      }
    }
    return {
      total,
      invalid: !!keyword && !pattern,
      rowOf(index: number) {
        if (index >= 0 && index < total) return offsets.findIndex((end) => index < end) - 1
      },
      // Virtuoso calls this only for rows in the viewport. Collapse adjacent highlights.
      partsAt(row: number, current: number) {
        if (!pattern || offsets[row] === offsets[row + 1]) return
        const { line } = lines[row]
        const parts: LogPart[] = []
        let index = offsets[row]
        let end = 0
        for (const match of line.matchAll(pattern)) {
          if (!match[0]) continue
          const start = match.index
          if (start > end) parts.push({ value: line.slice(end, start) })
          const selected = index++ === current
          const last = parts[parts.length - 1]
          if (last?.selected === selected) last.value += match[0]
          else parts.push({ value: match[0], selected })
          end = start + match[0].length
        }
        if (end < line.length) parts.push({ value: line.slice(end) })
        return parts
      },
    }
  }
}
