const historyLimit = 1024 * 1024

type StackLogLine = { id: number; line: string; eol: string }

// Compose can split a line across events. Only replace the unfinished row so
// completed lines keep their scroll anchors and search counts.
export function stackLogLines(text: string, firstId = 0) {
  const parts = text.split(/(\r?\n)/)
  const lines: StackLogLine[] = []
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i] || parts[i + 1]) lines.push({ id: firstId + lines.length, line: parts[i], eol: parts[i + 1] ?? '' })
  }
  return lines
}

export class StackLogBuffer {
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
      chunk = last.line + chunk
    }
    for (const row of stackLogLines(chunk, this.nextId)) {
      this.lines.push(row)
      this.nextId++
    }
    let drop = 0
    while (this.length > historyLimit) {
      const row = this.lines[drop]
      if (!row.eol) {
        // A single oversized line has no boundary. Start its tail on a full code point.
        const start = row.line.length - historyLimit
        const code = row.line.charCodeAt(start)
        const line = row.line.slice(code >= 0xdc00 && code <= 0xdfff ? start + 1 : start)
        this.lines[drop] = { ...row, line }
        this.length = line.length
        break
      }
      this.length -= row.line.length + row.eol.length
      drop++
    }
    if (drop) this.lines.splice(0, drop)
  }

  snapshot() {
    return this.lines.slice()
  }
}
