export const defaultLogOptions = { tail: 100, timestamps: false, follow: false }

export interface LogLine {
  id: number
  line: string
  stream?: string
  html?: string
  // Compose preserves its original separators, including an unterminated final line.
  eol?: string
}

export function logText(lines: LogLine[]) {
  return lines.map(({ line, eol }, i) => line + (eol ?? (i === lines.length - 1 ? '' : '\n'))).join('')
}

type LogPart = { value: string; selected?: boolean }

// Rows are immutable and retain their identity when the rolling window drops its oldest lines.
export function createLogSearch(keyword: string, regex: boolean) {
  const counts = new WeakMap<Pick<LogLine, 'line'>, number>()
  let pattern: RegExp | undefined
  try {
    if (keyword) pattern = new RegExp(regex ? keyword : keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  } catch {
    // An incomplete regular expression is a normal state while typing.
  }
  return (lines: Pick<LogLine, 'line'>[]) => {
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
      // Collapse adjacent highlights only for rows in the viewport.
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
