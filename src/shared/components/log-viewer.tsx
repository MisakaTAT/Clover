import { LoadingState, FilterSelect } from '@/shared/components'
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Clock, Copy, Download, Eraser, Pause, Play, RefreshCw, Regex, Square } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { copyText } from '@/shared/lib/clipboard'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { sanitizeHtml } from '@/shared/lib/sanitize-html'
import { saveTextFile } from '@/shared/lib/file-dialogs'
import { createLogSearch, logText, type defaultLogOptions, type LogLine } from '@/shared/lib/log-view'

const ColoredLogText = memo(function ColoredLogText({ html }: { html: string }) {
  return <span className="break-all whitespace-pre-wrap" dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }} />
})

interface LogViewerProps {
  name: string
  lines: LogLine[]
  status: 'loading' | 'idle' | 'live' | 'ended'
  options: typeof defaultLogOptions
  onOptionsChange: (options: typeof defaultLogOptions) => void
  filters: ReactNode
  onRefresh: () => void
  onClear: () => void
  active?: boolean
  refreshing?: boolean
  error?: unknown
}

export function LogViewer({
  name,
  lines,
  status,
  options,
  onOptionsChange,
  filters,
  onRefresh,
  onClear,
  active = true,
  refreshing,
  error,
}: LogViewerProps) {
  const { t } = useTranslation()
  const { tail, timestamps, follow } = options
  const [keyword, setKeyword] = useState('')
  const [regex, setRegex] = useState(false)
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState<LogLine[]>()
  const visible = status === 'live' && paused ? paused : lines
  useEffect(() => {
    if (status !== 'live') setPaused(undefined)
  }, [status])
  useEffect(() => {
    if (!visible.length) setIndex(0)
  }, [visible.length])
  const search = useDeferredValue(keyword)
  const searchLogs = useMemo(() => createLogSearch(search, regex), [search, regex])
  const { total, rowOf, partsAt, invalid } = useMemo(() => searchLogs(visible), [visible, searchLogs])
  const current = total ? index % total : 0
  const activeRow = rowOf(current)
  const jump = (step: number) => {
    if (total) setIndex((current + step + total) % total)
  }
  const viewport = useRef<HTMLDivElement>(null)
  const savedScrollTop = useRef<number | null>(null)
  const enabled = active && visible.length > 0
  const followOutput = follow && !keyword
  const getItemKey = useCallback((row: number) => visible[row].id, [visible])
  const rows = useVirtualizer({
    enabled,
    count: visible.length,
    getItemKey,
    getScrollElement: () => viewport.current,
    estimateSize: () => 20,
    anchorTo: 'end',
    followOnAppend: followOutput,
    scrollEndThreshold: 24,
  })
  useLayoutEffect(() => {
    if (!enabled) return
    if (followOutput) rows.scrollToEnd()
    else if (savedScrollTop.current !== null && viewport.current) {
      viewport.current.scrollTop = savedScrollTop.current
    }
  }, [enabled, followOutput, rows])
  useLayoutEffect(() => {
    if (enabled && activeRow != null) rows.scrollToIndex(activeRow, { align: 'center' })
  }, [enabled, activeRow, current, search, regex, rows])
  const following = follow && status !== 'ended'
  const followLabel = t(following ? 'ui.logs.stopFollow' : 'ui.logs.startFollow')
  const pauseLabel = t(paused ? 'ui.logs.resumeLogs' : 'ui.logs.pauseLogs')
  const busy = status === 'loading' || refreshing
  return (
    <div hidden={!active} className="@container flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
        <div className="flex min-w-52 flex-1 items-center gap-0.5 @max-3xl:basis-full">
          <Input
            type="search"
            aria-label={t('ui.workbench.search')}
            value={keyword}
            aria-invalid={invalid}
            placeholder={t('ui.workbench.search')}
            className="h-7"
            onChange={(e) => {
              setKeyword(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) jump(e.shiftKey ? -1 : 1)
            }}
          />
          <Button
            size="icon-sm"
            variant={regex ? 'default' : 'ghost'}
            aria-pressed={regex}
            aria-label={t('ui.workbench.regex')}
            title={t('ui.workbench.regex')}
            onClick={() => {
              setRegex(!regex)
              setIndex(0)
            }}
          >
            <Regex />
          </Button>
          {keyword && (
            <>
              <span
                aria-live="polite"
                className="min-w-12 text-center text-xs whitespace-nowrap text-muted-foreground tabular-nums"
              >
                {invalid ? t('ui.workbench.invalidRegex') : `${total ? current + 1 : 0} / ${total}`}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={!total}
                aria-label={t('ui.workbench.previous')}
                title={t('ui.workbench.previous')}
                onClick={() => jump(-1)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={!total}
                aria-label={t('ui.workbench.next')}
                title={t('ui.workbench.next')}
                onClick={() => jump(1)}
              >
                <ArrowDown />
              </Button>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {filters}
          <FilterSelect
            label={t('ui.workbench.tail')}
            value={String(tail)}
            onValueChange={(v) => onOptionsChange({ ...options, tail: Number(v) })}
            options={[50, 100, 200, 500, 1000, 5000].map((n) => ({
              value: String(n),
              label: t('ui.logs.tail', { count: String(n) }),
            }))}
          />
        </div>
        <span aria-hidden className="mx-0.5 hidden h-4 w-px shrink-0 bg-border @3xl:block" />
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            aria-label={t('ui.logs.timestamps')}
            variant={timestamps ? 'secondary' : 'ghost'}
            className={timestamps ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}
            title={t('ui.logs.showTimestamps')}
            aria-pressed={timestamps}
            onClick={() => onOptionsChange({ ...options, timestamps: !timestamps })}
          >
            <Clock />
          </Button>
          <Button
            size="sm"
            variant={following ? 'default' : 'outline'}
            title={followLabel}
            aria-label={followLabel}
            aria-pressed={following}
            onClick={() => {
              if (follow && status === 'ended') onRefresh()
              else onOptionsChange({ ...options, follow: !follow })
            }}
          >
            {following ? <Square /> : <Play />}
            {following ? t('ui.logs.stopFollow') : t('ui.logs.follow')}
          </Button>
          <Button
            size="icon-sm"
            variant={paused ? 'secondary' : 'ghost'}
            className={paused ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}
            disabled={!following || status !== 'live'}
            aria-label={pauseLabel}
            title={pauseLabel}
            onClick={() => setPaused(paused ? undefined : lines)}
          >
            {paused ? <Play /> : <Pause />}
          </Button>
        </div>
        <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
        <div className="flex items-center gap-0.5">
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
            disabled={busy}
            aria-label={t('ui.common.refresh')}
            title={t('ui.common.refresh')}
            onClick={() => {
              if (follow && status === 'ended') onOptionsChange({ ...options, follow: false })
              else onRefresh()
            }}
          >
            <RefreshCw className={busy ? 'animate-spin' : ''} />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
            disabled={!visible.length}
            aria-label={t('ui.logs.clearLogs')}
            title={t('ui.logs.clearLogs')}
            onClick={() => {
              onClear()
              if (paused) setPaused([])
            }}
          >
            <Eraser />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
            disabled={!visible.length}
            aria-label={t('ui.logs.copyAll')}
            title={t('ui.logs.copyAll')}
            onClick={() => void copyText(logText(visible))}
          >
            <Copy />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground"
            aria-label={t('ui.common.export')}
            title={t('ui.common.export')}
            disabled={!visible.length}
            onClick={() =>
              void saveTextFile(name + '.log', logText(visible, 'original')).catch((e) => toastAppError(e))
            }
          >
            <Download />
            <span className="@max-5xl:hidden">{t('ui.common.export')}</span>
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="px-3 py-2 text-sm text-destructive">
          {getErrorMessage(error)}
        </p>
      ) : (
        follow &&
        status === 'ended' && <p className="px-3 py-1 text-xs text-muted-foreground">{t('ui.logs.logsEnded')}</p>
      )}
      <div
        role="log"
        aria-live="off"
        className="min-h-0 flex-1 bg-[#0d1117] py-2 text-compact leading-5 text-slate-200 select-text"
      >
        {status === 'loading' && !lines.length ? (
          <LoadingState className="text-slate-400" label={t('ui.logs.connecting')} />
        ) : !visible.length ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            {t('ui.workbench.noLogs')}
          </div>
        ) : (
          <div
            ref={viewport}
            onScroll={(e) => {
              if (active) savedScrollTop.current = e.currentTarget.scrollTop
            }}
            className="h-full overflow-auto font-mono [overflow-anchor:none]"
          >
            <div className="relative" style={{ height: rows.getTotalSize() }}>
              {rows.getVirtualItems().map(({ key, index: row, start }) => {
                const line = visible[row]
                const matches = partsAt(row, current)
                return (
                  <div
                    key={key}
                    ref={rows.measureElement}
                    data-index={row}
                    title={line.stream}
                    style={{ transform: 'translateY(' + start + 'px)' }}
                    className="absolute inset-x-0 top-0 min-h-5 px-3 hover:bg-white/5"
                  >
                    {matches ? (
                      <span className="break-all whitespace-pre-wrap">
                        {matches.map((part, i) =>
                          part.selected === undefined ? (
                            part.value
                          ) : (
                            <mark
                              className={part.selected ? 'bg-orange-400 text-black' : 'bg-yellow-200 text-black'}
                              key={i}
                            >
                              {part.value}
                            </mark>
                          )
                        )}
                      </span>
                    ) : !line.html ? (
                      <span className="break-all whitespace-pre-wrap">{line.line}</span>
                    ) : (
                      <ColoredLogText html={line.html} />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
