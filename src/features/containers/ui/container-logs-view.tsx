import { LoadingState, FilterSelect } from '@/shared/components'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Clock, Copy, Download, Play, RefreshCw, Regex, Square } from 'lucide-react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { toastAppError } from '@/shared/lib/errors'
import { sanitizeHtml } from '@/shared/lib/sanitize-html'
import { saveTextFile } from '@/shared/lib/file-dialogs'
import { useContainerLogs } from '@/features/containers/api/use-container-logs'
import { filterLogs, highlightParts, searchLogs, type StreamFilter } from '@/features/containers/lib/log-view'

export function ContainerLogsView({
  envId,
  containerId,
  containerName,
}: {
  envId: string
  containerId: string
  containerName: string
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
  const ref = useRef<VirtuosoHandle>(null)
  const { lines, status } = useContainerLogs(envId, containerId, tail, timestamps, stream, seconds, follow, refresh)
  const visible = useMemo(() => filterLogs(lines, stream), [lines, stream])
  const { hits, byRow, invalid } = useMemo(() => searchLogs(visible, keyword, regex), [visible, keyword, regex])
  const current = hits.length ? index % hits.length : 0
  const activeRow = hits[current]?.row
  const jump = (step: number) => {
    if (hits.length) setIndex((current + step + hits.length) % hits.length)
  }
  useEffect(() => {
    if (activeRow != null) ref.current?.scrollToIndex({ index: activeRow, align: 'center' })
  }, [activeRow, current, keyword, regex])
  const text = () => visible.map((i) => i.line).join('\n')
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b p-2">
        <div className="flex min-w-48 flex-1 items-center gap-1">
          <Input
            type="search"
            value={keyword}
            aria-invalid={invalid}
            placeholder={t('ui.workbench.search')}
            className="h-7"
            onChange={(e) => {
              setKeyword(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') jump(e.shiftKey ? -1 : 1)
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
          <span
            aria-live="polite"
            className="min-w-12 text-center text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          >
            {invalid ? t('ui.workbench.invalidRegex') : `${hits.length ? current + 1 : 0} / ${hits.length}`}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!hits.length}
            title={t('ui.workbench.previous')}
            onClick={() => jump(-1)}
          >
            <ArrowUp />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!hits.length}
            title={t('ui.workbench.next')}
            onClick={() => jump(1)}
          >
            <ArrowDown />
          </Button>
        </div>
        <FilterSelect
          label={t('ui.workbench.stream')}
          value={stream}
          onValueChange={(v) => setStream(v as StreamFilter)}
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
          size="sm"
          variant={timestamps ? 'default' : 'outline'}
          title={t('ui.logs.showTimestamps')}
          aria-pressed={timestamps}
          onClick={() => setTimestamps(!timestamps)}
        >
          <Clock />
          {t('ui.logs.timestamps')}
        </Button>
        <Button
          size="sm"
          variant={follow ? 'default' : 'outline'}
          title={follow ? t('ui.logs.stopFollow') : t('ui.logs.startFollow')}
          aria-pressed={follow}
          onClick={() => setFollow(!follow)}
        >
          {follow ? <Square /> : <Play />}
          {follow ? t('ui.logs.stop') : t('ui.logs.follow')}
        </Button>
        <Button size="icon-sm" variant="ghost" title={t('ui.common.refresh')} onClick={() => setRefresh((n) => n + 1)}>
          <RefreshCw className={status === 'loading' ? 'animate-spin' : ''} />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          title={t('ui.logs.copyAll')}
          onClick={() => void navigator.clipboard.writeText(text()).catch((e) => toastAppError(e))}
        >
          <Copy />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void saveTextFile(containerName + '.log', text()).catch((e) => toastAppError(e))}
        >
          <Download />
          {t('ui.common.export')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 bg-[#0d1117] py-2 font-mono text-[13px] leading-5 text-slate-200 select-text">
        {status === 'loading' && !lines.length ? (
          <LoadingState className="text-slate-400" label={t('ui.logs.connecting')} />
        ) : (
          <Virtuoso
            ref={ref}
            data={visible}
            defaultItemHeight={20}
            followOutput={follow && !keyword}
            computeItemKey={(_, l) => l.id}
            itemContent={(row, line) => {
              const matches = byRow.get(row)
              return (
                <div className="flex items-start gap-3 px-3 hover:bg-white/5">
                  <span
                    className={line.stream === 'stderr' ? 'text-rose-400 select-none' : 'text-slate-500 select-none'}
                  >
                    {line.stream}
                  </span>
                  {matches ? (
                    <span className="break-all whitespace-pre-wrap">
                      {highlightParts(line.line, matches).map((part, i) =>
                        part.index === undefined ? (
                          part.value
                        ) : (
                          <mark
                            className={current === part.index ? 'bg-orange-400 text-black' : 'bg-yellow-200 text-black'}
                            key={i}
                          >
                            {part.value}
                          </mark>
                        )
                      )}
                    </span>
                  ) : (
                    <span
                      className="break-all whitespace-pre-wrap"
                      dangerouslySetInnerHTML={{ __html: sanitizeHtml(line.html) }}
                    />
                  )}
                </div>
              )
            }}
          />
        )}
      </div>
      <div className="flex gap-3 border-t px-3 py-1.5 text-xs text-muted-foreground">
        <span>{t('ui.logs.lineCount', { count: String(visible.length) })}</span>
        {status === 'ended' ? (
          t('ui.logs.ended')
        ) : status === 'live' ? (
          <span className="text-emerald-500">● {t('ui.logs.follow')}</span>
        ) : null}
      </div>
    </div>
  )
}
