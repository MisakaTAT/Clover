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
type Line = ContainerLogLine & { id: number; html: string }

export function useContainerLogs(
  envId: string,
  containerId: string,
  tail: number,
  timestamps: boolean,
  stream: StreamFilter,
  seconds: number,
  follow: boolean,
  refresh: number
) {
  const [lines, setLines] = useState<Line[]>([])
  const [status, setStatus] = useState<'loading' | 'live' | 'ended' | 'idle'>('loading')
  useEffect(() => {
    const query = logQuery(tail, timestamps, stream, seconds)
    const ansi = new AnsiUp()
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
        const html = ansi.ansi_to_html(line)
        pending.push({ stream, id: next++, html, line: line.replace(ansiControl, '') })
      }
      if (timer === undefined) timer = setTimeout(flush, 50)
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
      setStatus('loading')
      setLines([])
      if (!follow) {
        const result = await commands.getContainerLogsStructured(envId, containerId, query)
        if (active) {
          append(result.slice(-maxLines))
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
  }, [envId, containerId, tail, timestamps, stream, seconds, follow, refresh])
  return { lines, status }
}
