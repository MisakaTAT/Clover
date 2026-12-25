import { LoadingState, FilterSelect } from '@/shared/components'
import { useState, useMemo, useLayoutEffect, useRef, useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, RefreshCw, Pause, Play, Eraser } from 'lucide-react'
import { useStackLogs } from '@/features/stacks/api/use-stacks'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { saveTextFile } from '@/shared/lib/file-dialogs'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { commands, events, type StackLogChunk, type StackDetail } from '@/types/app-bindings'

const historyLimit = 1024 * 1024
const highlightLimit = 500

function trimHistory(text: string) {
  const start = text.length - historyLimit
  if (start <= 0) return text
  const newline = text.indexOf('\n', start - 1)
  if (newline >= 0) return text.slice(newline + 1)
  // A single oversized line has no boundary. Keep its tail starting on a full code point.
  const code = text.charCodeAt(start)
  return text.slice(code >= 0xdc00 && code <= 0xdfff ? start + 1 : start)
}

function useFollow(
  envId: string,
  stackId: string,
  tail: number,
  timestamps: boolean,
  service: string | null,
  enabled: boolean
) {
  const [revision, refresh] = useState(0)
  const [data, setData] = useState('')
  const [error, setError] = useState<unknown>()
  const [status, setStatus] = useState<'pending' | 'live' | 'ended'>('pending')
  const history = useRef('')
  useEffect(() => {
    history.current = ''
    setData('')
    setError(undefined)
    setStatus('pending')
    if (!enabled) return
    let disposed = false
    let id: string | undefined
    let unlisten: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    // The first events can arrive before the command returns its stream ID.
    const early: StackLogChunk[] = []
    function flush() {
      timer = undefined
      setData(history.current)
    }
    function receive(frame: StackLogChunk) {
      if (disposed) return
      if (!id) {
        early.push(frame)
        return
      }
      if (frame.stream_id !== id) return
      history.current = trimHistory(history.current + frame.chunk)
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
    data,
    error,
    isPending: status === 'pending',
    isFetching: status === 'pending',
    ended: status === 'ended',
    refetch: () => refresh((n) => n + 1),
    clear: () => {
      history.current = ''
      setData('')
    },
  }
}

function highlight(text: string, term: string) {
  if (!term) return text
  const pattern = new RegExp('(' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi')
  const output: ReactNode[] = []
  let offset = 0
  for (let count = 0; count < highlightLimit; count++) {
    const match = pattern.exec(text)
    if (!match) break
    output.push(text.slice(offset, match.index), <mark key={match.index}>{match[0]}</mark>)
    offset = pattern.lastIndex
  }
  output.push(text.slice(offset))
  return output
}

export function StackLogs({ detail }: { detail: StackDetail }) {
  const { t } = useTranslation()
  const { summary, services } = detail
  const [service, setService] = useState('')
  const [tail, setTail] = useState(100)
  const [timestamps, setTimestamps] = useState(false)
  const [term, setTerm] = useState('')
  const selected = services.includes(service) ? service : ''
  const [follow, setFollow] = useState(false)
  const [paused, setPaused] = useState<string>()
  const [cleared, setCleared] = useState<number>()
  const viewport = useRef<HTMLPreElement>(null)
  const atBottom = useRef(true)
  const snapshot = useStackLogs(summary.environment_id, summary.id, tail, timestamps, selected || null, !follow)
  const stream = useFollow(summary.environment_id, summary.id, tail, timestamps, selected || null, follow)
  const logs = follow ? stream : snapshot
  const text = follow ? (paused ?? stream.data) : cleared === snapshot.dataUpdatedAt ? '' : (snapshot.data ?? '')
  const output = useMemo(() => highlight(text, term), [text, term])
  useEffect(() => {
    setPaused(undefined)
    setCleared(undefined)
    atBottom.current = true
  }, [summary.environment_id, summary.id, selected, tail, timestamps, follow])
  useEffect(() => {
    if (stream.ended) setPaused(undefined)
  }, [stream.ended])
  useLayoutEffect(() => {
    const view = viewport.current
    if (view && follow && paused === undefined && atBottom.current) view.scrollTop = view.scrollHeight
  }, [text, follow, paused])
  return (
    <div className="flex h-full min-h-72 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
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
        <FilterSelect
          label={t('ui.workbench.tail')}
          value={String(tail)}
          onValueChange={(v) => setTail(Number(v))}
          options={[50, 100, 200, 500, 1000].map((n) => ({ value: String(n), label: t('ui.logs.tail', { count: n }) }))}
        />
        <label className="flex items-center gap-2 text-xs">
          <Switch size="sm" checked={timestamps} onCheckedChange={setTimestamps} />
          {t('ui.logs.timestamps')}
        </label>
        <label className="flex items-center gap-2 text-xs">
          <Switch size="sm" checked={follow} onCheckedChange={setFollow} />
          {t('ui.logs.startFollow')}
        </label>
        {follow && !stream.ended && (
          <Button
            variant="outline"
            size="icon-sm"
            disabled={stream.isPending}
            aria-label={t(paused === undefined ? 'ui.stacks.pauseLogs' : 'ui.stacks.resumeLogs')}
            title={t(paused === undefined ? 'ui.stacks.pauseLogs' : 'ui.stacks.resumeLogs')}
            onClick={() => setPaused(paused === undefined ? stream.data : undefined)}
          >
            {paused === undefined ? <Pause /> : <Play />}
          </Button>
        )}
        <Input
          type="search"
          className="h-7 min-w-32 flex-1"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={t('ui.common.search')}
          aria-label={t('ui.common.search')}
        />
        <Button
          variant="outline"
          size="icon-sm"
          disabled={logs.isFetching}
          aria-label={t('ui.common.refresh')}
          title={t('ui.common.refresh')}
          onClick={() => {
            setPaused(undefined)
            setCleared(undefined)
            atBottom.current = true
            void logs.refetch()
          }}
        >
          <RefreshCw />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={!text}
          aria-label={t('ui.stacks.clearLogs')}
          title={t('ui.stacks.clearLogs')}
          onClick={() => {
            if (follow) {
              atBottom.current = true
              stream.clear()
              if (paused !== undefined) setPaused('')
            } else setCleared(snapshot.dataUpdatedAt)
          }}
        >
          <Eraser />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!text}
          onClick={() => void saveTextFile(summary.name + '.log', text).catch((error) => toastAppError(error))}
        >
          <Download />
          {t('ui.common.export')}
        </Button>
      </div>
      {follow && stream.ended && !stream.error && (
        <p className="text-xs text-muted-foreground">{t('ui.stacks.logsEnded')}</p>
      )}
      {!!logs.error && (
        <p role="alert" className="text-destructive">
          {getErrorMessage(logs.error)}
        </p>
      )}
      <pre
        ref={viewport}
        onScroll={({ currentTarget: view }) => {
          atBottom.current = view.scrollHeight - view.scrollTop - view.clientHeight <= 24
        }}
        className="flex-1 overflow-auto rounded-lg bg-zinc-950 p-4 text-xs leading-relaxed break-all whitespace-pre-wrap text-zinc-100"
      >
        {logs.isPending ? <LoadingState className="text-zinc-400" /> : text ? output : t('ui.stacks.noLogs')}
      </pre>
    </div>
  )
}
