import { useState, useMemo, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useStackLogs } from '@/features/stacks/api/use-stacks'
import { StackLogBuffer, stackLogLines } from '@/features/stacks/model/stack-log-buffer'
import { FilterSelect } from '@/shared/components'
import { LogViewer } from '@/shared/components/log-viewer'
import { defaultLogOptions, type LogLine } from '@/shared/lib/log-view'
import { commands, events, type StackLogChunk, type StackDetail } from '@/types/app-bindings'

function useFollow(
  envId: string,
  stackId: string,
  tail: number,
  timestamps: boolean,
  service: string | null,
  enabled: boolean
) {
  const [revision, refresh] = useState(0)
  const [lines, setLines] = useState<LogLine[]>([])
  const [error, setError] = useState<unknown>()
  const [status, setStatus] = useState<'loading' | 'live' | 'ended'>('loading')
  const history = useRef(new StackLogBuffer())
  useEffect(() => {
    history.current = new StackLogBuffer()
    setLines([])
    setError(undefined)
    setStatus('loading')
    if (!enabled) return
    let disposed = false
    let id: string | undefined
    let unlisten: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    // The first events can arrive before the command returns its stream ID.
    const early: StackLogChunk[] = []
    function flush() {
      timer = undefined
      setLines(history.current.snapshot())
    }
    function receive(frame: StackLogChunk) {
      if (disposed) return
      if (!id) {
        early.push(frame)
        return
      }
      if (frame.stream_id !== id) return
      history.current.append(frame.chunk)
      if (frame.done) {
        clearTimeout(timer)
        flush()
        setStatus('ended')
        setError(frame.error)
        unlisten?.()
        unlisten = undefined
      } else if (timer === undefined) timer = setTimeout(flush, 50)
    }
    async function start() {
      unlisten = await events.stackLogChunk.listen(({ payload }) => receive(payload))
      if (disposed) return unlisten()
      id = await commands.startStackLogStream(envId, stackId, tail, timestamps, service)
      if (disposed) return commands.stopStackLogStream(id)
      setStatus('live')
      early.forEach(receive)
      early.length = 0
    }
    void start().catch((cause) => {
      if (disposed) return
      unlisten?.()
      unlisten = undefined
      setStatus('ended')
      setError(cause)
    })
    return () => {
      disposed = true
      clearTimeout(timer)
      unlisten?.()
      if (id) void commands.stopStackLogStream(id).catch(() => {})
    }
  }, [envId, stackId, tail, timestamps, service, enabled, revision])
  return {
    lines,
    error,
    status,
    refetch: () => refresh((n) => n + 1),
    clear: () => {
      history.current = new StackLogBuffer()
      setLines([])
    },
  }
}

export function StackLogs({ detail }: { detail: StackDetail }) {
  const { t } = useTranslation()
  const { summary, services } = detail
  const [service, setService] = useState('')
  const selected = services.includes(service) ? service : ''
  const [options, setOptions] = useState(defaultLogOptions)
  const { tail, timestamps, follow } = options
  const [cleared, setCleared] = useState<number>()
  const snapshot = useStackLogs(summary.environment_id, summary.id, tail, timestamps, selected || null, !follow)
  const stream = useFollow(summary.environment_id, summary.id, tail, timestamps, selected || null, follow)
  const snapshotLines = useMemo(() => stackLogLines(snapshot.data ?? ''), [snapshot.data])
  useEffect(() => {
    setCleared(undefined)
  }, [summary.environment_id, summary.id, selected, tail, timestamps, follow])
  return (
    <LogViewer
      name={summary.name}
      lines={follow ? stream.lines : cleared === snapshot.dataUpdatedAt ? [] : snapshotLines}
      status={follow ? stream.status : snapshot.isPending ? 'loading' : 'idle'}
      refreshing={!follow && snapshot.isFetching}
      error={follow ? stream.error : snapshot.error}
      options={options}
      onOptionsChange={setOptions}
      onRefresh={() => {
        if (follow) stream.refetch()
        else {
          setCleared(undefined)
          void snapshot.refetch()
        }
      }}
      onClear={() => {
        if (follow) stream.clear()
        else setCleared(snapshot.dataUpdatedAt)
      }}
      filters={
        <FilterSelect
          className="max-w-56"
          label={t('ui.stacks.allServices')}
          value={selected}
          onValueChange={setService}
          options={[
            { value: '', label: t('ui.stacks.allServices') },
            ...services.map((name) => ({ value: name, label: name })),
          ]}
        />
      }
    />
  )
}
