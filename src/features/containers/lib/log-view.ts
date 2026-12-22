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

export function logAssembler() {
  const buffers = { stdout: '', stderr: '' }
  return {
    push(channel: string, chunk: string) {
      const stream = channel === 'stderr' ? 'stderr' : 'stdout'
      const parts = (buffers[stream] + chunk).split('\n')
      buffers[stream] = parts.pop() ?? ''
      return parts.map((line) => ({ stream, line: line.replace(/\r$/, '') }))
    },
    finish() {
      return Object.entries(buffers)
        .filter(([, line]) => line.length)
        .map(([stream, line]) => ({ stream, line }))
    },
  }
}

type LogHit = { row: number; start: number; end: number; index: number }
export function searchLogs(lines: ContainerLogLine[], keyword: string, regex: boolean) {
  const hits: LogHit[] = []
  const byRow = new Map<number, LogHit[]>()
  if (!keyword) return { hits, byRow, invalid: false }
  let pattern: RegExp
  try {
    pattern = new RegExp(regex ? keyword : keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  } catch {
    return { hits, byRow, invalid: true }
  }
  lines.forEach(({ line }, row) => {
    const matches: LogHit[] = []
    for (const match of line.matchAll(pattern)) {
      if (!match[0]) continue
      const start = match.index!
      const hit = { row, start, end: start + match[0].length, index: hits.length }
      hits.push(hit)
      matches.push(hit)
    }
    if (matches.length) byRow.set(row, matches)
  })
  return { hits, byRow, invalid: false }
}

export function highlightParts(line: string, hits: LogHit[]) {
  const parts: { value: string; index?: number }[] = []
  let start = 0
  for (const hit of hits) {
    if (hit.start > start) parts.push({ value: line.slice(start, hit.start) })
    parts.push({ value: line.slice(hit.start, hit.end), index: hit.index })
    start = hit.end
  }
  if (start < line.length) parts.push({ value: line.slice(start) })
  return parts
}
