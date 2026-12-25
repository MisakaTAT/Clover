import { LoadingState, FilterSelect } from '@/shared/components'
import { useCallback, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Clock, Copy, Download, Play, RefreshCw, Regex, Square } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { copyText } from '@/shared/lib/clipboard'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { toastAppError } from '@/shared/lib/errors'
import { sanitizeHtml } from '@/shared/lib/sanitize-html'
import { saveTextFile } from '@/shared/lib/file-dialogs'
import { useContainerLogs } from '@/features/containers/api/use-container-logs'
import { createLogSearch, filterLogs, type StreamFilter } from '@/features/containers/lib/log-view'

export function ContainerLogsView({
  envId,
  containerId,
  containerName,
  active,
}: {
  envId: string
  containerId: string
  containerName: string
  active: boolean
}) {
  const { t } = useTranslation()
  const [keyword, setKeyword] = useState('')
  const [regex, setRegex] = useState(false)
  const [stream, setStream] = useState<StreamFilter>('all')
  const [seconds, setSeconds] = useState(0)
  const [tail, setTail] = useState(100)
  const [timestamps, setTimestamps] = useState(false)
  const [follow, setFollow] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [index, setIndex] = useState(0)
  const { lines, status } = useContainerLogs({
    envId,
    containerId,
    tail,
    timestamps,
    stream,
    seconds,
    follow,
    refresh,
    enabled: active,
  })
  const visible = useMemo(() => filterLogs(lines, stream), [lines, stream])
  const search = useDeferredValue(keyword)
  const searchLogs = useMemo(() => createLogSearch(search, regex), [search, regex])
  const { total, rowOf, partsAt, invalid } = useMemo(() => searchLogs(visible), [visible, searchLogs])
  const current = total ? index % total : 0
  const activeRow = rowOf(current)
  const jump = (step: number) => {
    if (total) setIndex((current + step + total) % total)
  }
  const viewport = useRef<HTMLDivElement>(null)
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
  })
  useLayoutEffect(() => {
    if (enabled && followOutput) rows.scrollToEnd()
  }, [enabled, followOutput, rows])
  useLayoutEffect(() => {
    if (enabled && activeRow != null) rows.scrollToIndex(activeRow, { align: 'center' })
  }, [enabled, activeRow, current, search, regex, rows])
  if (!active) return null
  const following = follow && status !== 'ended'
  const text = () => visible.map((i) => i.line).join('\n')
  return (
    <div className="@container flex h-full min-h-0 flex-col">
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
                title={t('ui.workbench.previous')}
                onClick={() => jump(-1)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={!total}
                title={t('ui.workbench.next')}
                onClick={() => jump(1)}
              >
                <ArrowDown />
              </Button>
            </>
          )}
        </div>
        <FilterSelect
          label={t('ui.workbench.stream')}
          value={stream}
          onValueChange={(v) => {
            setStream(v as StreamFilter)
            setIndex(0)
          }}
          options={[
            { value: 'all', label: t('ui.workbench.all') },
            { value: 'stdout', label: 'stdout' },
            { value: 'stderr', label: 'stderr' },
          ]}
        />
        <FilterSelect
          label={t('ui.workbench.range')}
          value={String(seconds)}
          onValueChange={(v) => setSeconds(Number(v))}
          options={[
            { value: '0', label: t('ui.workbench.allTime') },
            { value: '900', label: '15m' },
            { value: '3600', label: '1h' },
            { value: '86400', label: '24h' },
          ]}
        />
        <FilterSelect
          label={t('ui.workbench.tail')}
          value={String(tail)}
          onValueChange={(v) => setTail(Number(v))}
          options={[50, 100, 200, 500, 1000, 5000].map((n) => ({
            value: String(n),
            label: t('ui.logs.tail', { count: String(n) }),
          }))}
        />
        <Button
          size="icon-sm"
          aria-label={t('ui.logs.timestamps')}
          variant={timestamps ? 'default' : 'outline'}
          title={t('ui.logs.showTimestamps')}
          aria-pressed={timestamps}
          onClick={() => setTimestamps(!timestamps)}
        >
          <Clock />
        </Button>
        <Button
          size="sm"
          variant={following ? 'default' : 'outline'}
          title={following ? t('ui.logs.stopFollow') : t('ui.logs.startFollow')}
          aria-pressed={following}
          onClick={() => {
            if (follow && status === 'ended') setRefresh((n) => n + 1)
            else setFollow(!follow)
          }}
        >
          {following ? <Square /> : <Play />}
          {following ? t('ui.logs.stop') : t('ui.logs.follow')}
        </Button>
        <Button size="icon-sm" variant="ghost" title={t('ui.common.refresh')} onClick={() => setRefresh((n) => n + 1)}>
          <RefreshCw className={status === 'loading' ? 'animate-spin' : ''} />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={!visible.length}
          title={t('ui.logs.copyAll')}
          onClick={() => void copyText(text())}
        >
          <Copy />
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label={t('ui.common.export')}
          title={t('ui.common.export')}
          disabled={!visible.length}
          onClick={() => void saveTextFile(containerName + '.log', text()).catch((e) => toastAppError(e))}
        >
          <Download />
          <span className="@max-5xl:hidden">{t('ui.common.export')}</span>
        </Button>
      </div>
      <div className="min-h-0 flex-1 bg-[#0d1117] py-2 font-mono text-[13px] leading-5 text-slate-200 select-text">
        {status === 'loading' && !lines.length ? (
          <LoadingState className="text-slate-400" label={t('ui.logs.connecting')} />
        ) : !visible.length ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            {t('ui.workbench.noLogs')}
          </div>
        ) : (
          <div ref={viewport} className="h-full overflow-auto [overflow-anchor:none]">
            <div className="relative" style={{ height: rows.getTotalSize() }}>
              {rows.getVirtualItems().map(({ key, index: row, start }) => {
                const line = visible[row]
                const matches = partsAt(row, current)
                return (
                  <div
                    key={key}
                    ref={rows.measureElement}
                    data-index={row}
                    style={{ transform: 'translateY(' + start + 'px)' }}
                    className="absolute inset-x-0 top-0 flex items-start gap-3 px-3 hover:bg-white/5"
                  >
                    <span
                      className={line.stream === 'stderr' ? 'text-rose-400 select-none' : 'text-slate-500 select-none'}
                    >
                      {line.stream}
                    </span>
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
                      <span
                        className="break-all whitespace-pre-wrap"
                        dangerouslySetInnerHTML={{ __html: sanitizeHtml(line.html) }}
                      />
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
