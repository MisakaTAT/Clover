import { createLogFormatter, type LogLine } from '@/shared/lib/log-view'

const historyLimit = 1024 * 1024

type StackLogLine = LogLine & { raw: string; eol: string }

// Compose can split a line across events. Only replace the unfinished row so
// completed lines keep their scroll anchors and search counts.
export function stackLogLines(text: string, firstId = 0, format = createLogFormatter('line')) {
  const parts = text.split(/(\r?\n)/)
  const lines: StackLogLine[] = []
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i]
    const eol = parts[i + 1] ?? ''
    if (raw || eol) lines.push({ id: firstId + lines.length, raw, eol, ...format(raw) })
  }
  return lines
}

export class StackLogBuffer {
  private readonly format = createLogFormatter('line')
  private lines: StackLogLine[] = []
  private length = 0
  private nextId = 0

  append(chunk: string) {
    if (!chunk) return
    this.length += chunk.length
    const last = this.lines[this.lines.length - 1]
    if (last && !last.eol) {
      this.lines.pop()
      this.nextId = last.id
      chunk = last.raw + chunk
    }
    for (const row of stackLogLines(chunk, this.nextId, this.format)) {
      this.lines.push(row)
      this.nextId++
    }
    let drop = 0
    while (this.length > historyLimit) {
      const row = this.lines[drop]
      if (!row.eol) {
        // A single oversized line has no boundary. Start its tail on a full code point.
        const start = row.raw.length - historyLimit
        const code = row.raw.charCodeAt(start)
        const raw = row.raw.slice(code >= 0xdc00 && code <= 0xdfff ? start + 1 : start)
        this.lines[drop] = { id: row.id, raw, eol: '', ...this.format(raw) }
        this.length = raw.length
        break
      }
      this.length -= row.raw.length + row.eol.length
      drop++
    }
    if (drop) this.lines.splice(0, drop)
  }

  snapshot() {
    return this.lines.slice()
  }
}
