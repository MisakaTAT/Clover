import { useEffect, useRef, useState } from 'react'
import { createLogFormatter } from '@/shared/lib/log-view'
import { commands, type LogFrame, type ContainerLogLine } from '@/types/app-bindings'
import { Channel } from '@tauri-apps/api/core'
import { toastAppError } from '@/shared/lib/errors'
import {
  limitLogLine,
  logAssembler,
  logHistory,
  logQuery,
  maxLogLines,
  type StreamFilter,
} from '@/features/containers/lib/log-view'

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
  const [truncated, setTruncated] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const clear = useRef<() => void>(undefined)
  const [status, setStatus] = useState<'loading' | 'live' | 'ended' | 'idle'>('loading')
  const lastRequestKey = useRef<string | null>(null)
  const snapshotKey = useRef<string | null>(null)
  useEffect(() => {
    const requestKey = `${envId}\0${containerId}\0${tail}\0${timestamps}\0${stream}\0${seconds}\0${follow}\0${refresh}`
    const queryChanged = lastRequestKey.current !== requestKey
    if (!enabled) {
      if (queryChanged && lastRequestKey.current !== null) {
        lastRequestKey.current = null
        snapshotKey.current = null
        setLines([])
        setTruncated(false)
        setStatus('loading')
      }
      return
    }
    if (!follow && snapshotKey.current === requestKey) {
      clear.current = () => {
        setLines([])
        setTruncated(false)
      }
      return
    }
    if (queryChanged) {
      lastRequestKey.current = requestKey
      snapshotKey.current = null
      setStatus('loading')
      setTruncated(false)
      setLines([])
    }
    const query = logQuery(tail, timestamps, stream, seconds)
    let format = createLogFormatter('stream')
    let assembler = logAssembler()
    let ended = false
    let active = true
    let id: string | undefined
    let next = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let history = logHistory<Line>()
    clear.current = () => {
      clearTimeout(timer)
      setTruncated(false)
      history = logHistory<Line>()
      assembler = logAssembler()
      format = createLogFormatter('stream')
      flush()
    }
    function flush() {
      timer = undefined
      if (!active) return
      if (follow) setTruncated(history.truncated)
      setLines(history.snapshot())
    }
    function append(items: ContainerLogLine[]) {
      for (const { stream, line } of items) {
        history.append({ stream, id: next++, ...format(limitLogLine(line)) })
      }
      if (follow && items.length && timer === undefined) timer = setTimeout(flush, 50)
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
          const recent = result.lines.slice(-maxLogLines)
          append(recent)
          setTruncated(result.truncated || history.truncated || result.lines.length > maxLogLines)
          flush()
          snapshotKey.current = requestKey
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
      clear.current = undefined
      clearTimeout(timer)
      if (id && !ended) void commands.stopLogStream(id).catch(() => {})
    }
  }, [envId, containerId, tail, timestamps, stream, seconds, follow, refresh, enabled])
  return { lines, status, truncated, clear: () => clear.current?.() }
}
