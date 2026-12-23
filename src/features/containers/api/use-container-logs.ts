import { useEffect, useState } from 'react'
import { AnsiUp } from 'ansi_up'
import { commands, type LogFrame, type ContainerLogLine } from '@/types/app-bindings'
import { Channel } from '@tauri-apps/api/core'
import { toastAppError } from '@/shared/lib/errors'
import { logAssembler, logQuery, type StreamFilter } from '@/features/containers/lib/log-view'

const maxLines = 5000
// Docker TTY output uses ESC [ for ANSI control sequences.
const escape = String.fromCharCode(27)
const ansiControl = new RegExp(escape + String.raw`\[[0-9;?]*[ -/]*[@-~]`, 'g')
type Line = ContainerLogLine & { id: number; html?: string }

interface LogOptions {
  envId: string
  containerId: string
  tail: number
  timestamps: boolean
  stream: StreamFilter
  seconds: number
  follow: boolean
  refresh: number
  enabled: boolean
}

export function useContainerLogs({
  envId,
  containerId,
  tail,
  timestamps,
  stream,
  seconds,
  follow,
  refresh,
  enabled,
}: LogOptions) {
  const [lines, setLines] = useState<Line[]>([])
  const [status, setStatus] = useState<'loading' | 'live' | 'ended' | 'idle'>('loading')
  useEffect(() => {
    setStatus('loading')
    setLines([])
    if (!enabled) return
    const query = logQuery(tail, timestamps, stream, seconds)
    let ansi: AnsiUp | undefined
    const assembler = logAssembler()
    let ended = false
    let active = true
    let id: string | undefined
    let next = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let pending: Line[] = []
    function flush() {
      timer = undefined
      if (!active || !pending.length) return
      const batch = pending
      pending = []
      setLines((old) => old.concat(batch).slice(-maxLines))
    }
    function append(items: ContainerLogLine[]) {
      for (const { line, stream } of items) {
        // ANSI styling may carry over to later lines. Plain streams need no HTML.
        if (!ansi && !line.includes(escape)) {
          pending.push({ stream, id: next++, line })
          continue
        }
        ansi ??= new AnsiUp()
        const html = ansi.ansi_to_html(line)
        pending.push({ stream, id: next++, html, line: line.replace(ansiControl, '') })
      }
      if (pending.length > maxLines) pending = pending.slice(-maxLines)
      if (follow && pending.length && timer === undefined) timer = setTimeout(flush, 50)
    }
    function receive(frame: LogFrame) {
      if (!active || ended) return
      if (frame.type === 'data') append(assembler.push(frame.stream, frame.chunk))
      else {
        ended = true
        append(assembler.finish())
        clearTimeout(timer)
        flush()
        setStatus('ended')
      }
    }
    async function start() {
      if (!follow) {
        const result = await commands.getContainerLogsStructured(envId, containerId, query)
        if (active) {
          append(result.slice(-maxLines))
          flush()
          setStatus('idle')
        }
        return
      }
      const output = new Channel<LogFrame>(receive)
      id = await commands.startLogStreamFiltered(envId, containerId, query, output)
      if (!active && !ended) await commands.stopLogStream(id)
      else if (active && !ended) setStatus('live')
    }
    void start().catch((error) => {
      if (active) {
        setStatus('ended')
        toastAppError(error)
      }
    })
    return () => {
      active = false
      clearTimeout(timer)
      if (id && !ended) void commands.stopLogStream(id).catch(() => {})
    }
  }, [envId, containerId, tail, timestamps, stream, seconds, follow, refresh, enabled])
  return { lines, status }
}
