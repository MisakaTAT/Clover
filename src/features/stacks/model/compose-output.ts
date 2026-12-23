const ansi = new RegExp(String.fromCharCode(27) + String.raw`(?:\[[0-9;?]*[ -/]*(?:[@-~]|$)|$)`, 'g')
const layer =
  /^\s*((?:sha256:)?[\da-f]{6,64}):?\s+(Pulling fs layer|Waiting|Downloading|Verifying Checksum|Download complete|Extracting|Pull complete|Already exists|Retrying|Pushed|Pushing|Layer already exists)\b(.*)$/i
const bar = /^\[([=> ]+)\]\s*(.*)$/

function formatLayer(id: string, status: string, detail: string) {
  const match = bar.exec(detail.trim())
  if (!match) return id + ' ' + status + detail.trimEnd()
  // Leave room for the byte counts even in the installation dialog.
  const width = 24
  const filled = match[1].trimEnd().length
  const size = Math.round((filled / match[1].length) * width)
  const arrow = match[1].includes('>') ? '='.repeat(Math.max(0, size - 1)) + '>' : '='.repeat(size)
  return (id + ' ' + status.padEnd(11) + ' [' + arrow.padEnd(width) + ']  ' + match[2]).trimEnd()
}

// Compose writes full progress lines to a pipe. Keep the first position of each
// layer while appending ordinary messages, even when several pulls interleave.
export class ComposeOutput {
  private rows = new Map<string | number, string>()
  private sequence = 0
  private length = 0
  private pending = ''
  private readonly limit: number
  private cached?: string
  truncated = false

  constructor(limit: number) {
    this.limit = limit
  }

  write(chunk: string) {
    this.cached = undefined
    // Defer a final CR until we know whether the next chunk starts with LF.
    const parts = (this.pending + chunk).split(/(\r\n|\n|\r(?!$))/)
    this.pending = parts.pop()!
    for (let i = 0; i < parts.length; i += 2) {
      const line = parts[i].replace(ansi, '')
      const match = layer.exec(line)
      if (match) this.put(match[1], formatLayer(match[1], match[2], match[3]))
      else if (parts[i + 1] !== '\r') this.put(this.sequence++, line)
    }
    if (this.pending.length > this.limit) {
      this.pending = this.pending.slice(-this.limit)
      this.truncated = true
    }
  }

  private put(key: string | number, line: string) {
    const previous = this.rows.get(key)
    if (previous !== undefined) this.length -= previous.length + 1
    this.rows.set(key, line)
    this.length += line.length + 1
    while (this.length > this.limit + 1) {
      this.truncated = true
      const [first, value] = this.rows.entries().next().value!
      if (this.rows.size === 1) {
        this.rows.set(first, value.slice(-this.limit))
        this.length = this.limit + 1
        break
      }
      this.rows.delete(first)
      this.length -= value.length + 1
    }
  }

  finish() {
    if (this.pending) this.write('\n')
  }

  get text() {
    if (this.cached !== undefined) return this.cached
    const tail = this.pending.replace(ansi, '').trimEnd()
    const match = layer.exec(tail)
    let rows = this.rows
    // Preview a complete bar without waiting for the next carriage return.
    // Keep incomplete layer updates out of the scrollback until the rest arrives.
    if (match && (!match[3].includes('[') || match[3].includes(']'))) {
      rows = new Map(rows)
      rows.set(match[1], formatLayer(match[1], match[2], match[3]))
    }
    const lines = Array.from(rows.values())
    if (tail && !match && !/^\s*[\da-f]{6,64}:?(?:\s+\w*)?$/i.test(tail)) lines.push(tail)
    this.cached = lines.join('\n').slice(-this.limit).trimEnd()
    return this.cached
  }
}

export function composeDetail(detail?: string | null) {
  if (!detail) return ''
  const output = new ComposeOutput(Infinity)
  output.write(detail)
  output.finish()
  return output.text.trim()
}
