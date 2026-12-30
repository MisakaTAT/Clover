import { AnsiUp } from 'ansi_up'
import { sanitizeHtml } from '@/shared/lib/sanitize-html'

export const defaultLogOptions = { tail: 100, timestamps: false, follow: false }

export interface LogLine {
  id: number
  line: string
  stream?: string
  html?: string
  raw?: string
  // Compose preserves its original separators, including an unterminated final line.
  eol?: string
}

const escape = String.fromCharCode(27)
const ansiControl = new RegExp(escape + String.raw`\[[0-9;?]*[ -/]*[@-~]`, 'g')
const incompleteControl = new RegExp(escape + '(?:\\[[0-9;?]*[ -/]*)?$')

export function createLogFormatter(scope: 'stream' | 'line') {
  let ansi: AnsiUp | undefined
  return (raw: string) => {
    if (!raw.includes(escape) && (!ansi || scope === 'line')) return { line: raw }
    ansi ??= new AnsiUp()
    // Compose interleaves services. Reset each row and withhold a split CSI until the next frame.
    const text = scope === 'line' ? raw.replace(incompleteControl, '') : raw
    const html = sanitizeHtml(ansi.ansi_to_html(scope === 'line' ? escape + '[0m' + text : text))
    return { line: text.replace(ansiControl, ''), html }
  }
}

export function logText(lines: LogLine[], format: 'plain' | 'original' = 'plain') {
  return lines
    .map(({ line, raw, eol }, i) => {
      const text = format === 'original' ? (raw ?? line) : line
      return text + (eol ?? (i === lines.length - 1 ? '' : '\n'))
    })
    .join('')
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
