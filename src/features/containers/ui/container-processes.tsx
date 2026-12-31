import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Copy, Play, RefreshCw, Square } from 'lucide-react'
import { qk } from '@/shared/api/query-keys'
import { EmptyState, FilterSelect, LoadingState, SearchInput } from '@/shared/components'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/table'
import { useCopyState } from '@/shared/lib/clipboard'
import { formatBytes, MISSING_VALUE } from '@/shared/lib/format'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { commands } from '@/types/app-bindings'

const NUMERIC_COLUMNS = new Set(['PID', 'PPID', 'C', '%CPU', 'CPU', '%MEM', 'MEM', 'RSS', 'VSZ', 'SZ'])
const KIB_COLUMNS = new Set(['RSS', 'VSZ'])
const PERCENT_COLUMNS = new Set(['%CPU', '%MEM'])
const COMMAND_COLUMNS = new Set(['COMMAND', 'CMD', 'ARGS'])
const STATUS_COLUMNS = new Set(['STAT', 'S', 'STATE'])

function parseNumeric(raw: string): number {
  const num = Number.parseFloat(raw.replace(/%$/, '').trim())
  return Number.isFinite(num) ? num : -Infinity
}

function CopyCommandButton({ command, label }: { command: string; label: string }) {
  const { copied, copy } = useCopyState()
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      className="size-5 shrink-0 text-muted-foreground/70 opacity-0 transition-opacity group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100"
      aria-label={label}
      title={label}
      onClick={() => void copy(command)}
    >
      {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
    </Button>
  )
}

function formatCell(title: string, raw: string | undefined, copyLabel: string) {
  const value = raw?.trim() ?? ''
  if (!value) return MISSING_VALUE
  const upper = title.toUpperCase()

  if (COMMAND_COLUMNS.has(upper)) {
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground select-text" title={value}>
          {value}
        </span>
        <CopyCommandButton command={value} label={copyLabel} />
      </div>
    )
  }

  if (STATUS_COLUMNS.has(upper)) {
    return (
      <span className="inline-block rounded bg-muted px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground">
        {value}
      </span>
    )
  }

  if (KIB_COLUMNS.has(upper)) {
    const kib = Number(value)
    if (Number.isFinite(kib) && kib >= 0) {
      return (
        <span className="font-mono text-xs text-foreground/85 tabular-nums" title={`${value} KiB`}>
          {formatBytes(kib * 1024)}
        </span>
      )
    }
  }

  if (PERCENT_COLUMNS.has(upper)) {
    const num = parseNumeric(value)
    const formatted = value.endsWith('%') ? value : `${value}%`
    return (
      <span
        className={cn(
          'font-mono text-xs tabular-nums',
          num >= 90
            ? 'font-medium text-destructive'
            : num >= 50
              ? 'font-medium text-warning-foreground'
              : 'text-foreground/85'
        )}
      >
        {formatted}
      </span>
    )
  }

  if (upper === 'PID') {
    return <span className="font-mono text-xs font-medium text-foreground tabular-nums select-all">{value}</span>
  }

  if (NUMERIC_COLUMNS.has(upper)) {
    return <span className="font-mono text-xs text-muted-foreground tabular-nums">{value}</span>
  }

  return (
    <span className="block max-w-36 truncate text-xs text-muted-foreground select-text" title={value}>
      {value}
    </span>
  )
}

const REFRESH_INTERVALS = [1, 2, 3, 5, 10, 30] as const

export function ContainerProcesses({
  envId,
  containerId,
  active,
}: {
  envId: string
  containerId: string
  active: boolean
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [intervalSecs, setIntervalSecs] = useState(3)
  const [sort, setSort] = useState<{ col: number; dir: 'asc' | 'desc' } | null>(null)

  const query = useQuery({
    queryKey: [...qk.containers(envId), containerId, 'processes'],
    queryFn: () => commands.getContainerProcesses(envId, containerId),
    enabled: active,
    refetchInterval: active && autoRefresh ? intervalSecs * 1000 : false,
    refetchIntervalInBackground: false,
  })

  const titles = useMemo(() => query.data?.titles ?? [], [query.data])
  const allRows = useMemo(() => query.data?.processes ?? [], [query.data])
  const keyword = search.trim().toLowerCase()

  const rows = useMemo(() => {
    const filtered = keyword
      ? allRows.filter((cells) => cells.some((cell) => cell.toLowerCase().includes(keyword)))
      : allRows
    if (!sort || sort.col < 0 || sort.col >= titles.length) return filtered
    const colTitle = titles[sort.col].toUpperCase()
    const isNumeric = NUMERIC_COLUMNS.has(colTitle)
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      const av = a[sort.col] ?? ''
      const bv = b[sort.col] ?? ''
      if (isNumeric) return (parseNumeric(av) - parseNumeric(bv)) * dir
      return av.localeCompare(bv) * dir
    })
  }, [allRows, keyword, sort, titles])

  function toggleSort(col: number) {
    setSort((prev) => {
      if (!prev || prev.col !== col) {
        const isNumeric = NUMERIC_COLUMNS.has((titles[col] ?? '').toUpperCase())
        return { col, dir: isNumeric ? 'desc' : 'asc' }
      }
      if (prev.dir === 'desc') return { col, dir: 'asc' }
      if (prev.dir === 'asc') return null
      return null
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
        <SearchInput
          size="sm"
          className="max-w-72 min-w-40 flex-1"
          inputClassName="h-7 text-xs"
          placeholder={t('ui.containers.searchProcesses')}
          value={search}
          onChange={setSearch}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSearch('')
          }}
        />
        {query.data && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {keyword
              ? `${rows.length} / ${allRows.length}`
              : t('ui.containers.processCount', { count: allRows.length })}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <FilterSelect
            label={t('ui.containers.refreshInterval')}
            value={String(intervalSecs)}
            onValueChange={(v) => setIntervalSecs(Number(v))}
            className="w-18 text-xs tabular-nums"
            options={REFRESH_INTERVALS.map((secs) => ({ value: String(secs), label: `${secs}s` }))}
          />
          <Button
            type="button"
            size="sm"
            variant={autoRefresh ? 'default' : 'outline'}
            aria-pressed={autoRefresh}
            title={t(autoRefresh ? 'ui.containers.pauseRefresh' : 'ui.containers.autoRefresh')}
            aria-label={t(autoRefresh ? 'ui.containers.pauseRefresh' : 'ui.containers.autoRefresh')}
            onClick={() => setAutoRefresh((v) => !v)}
          >
            {autoRefresh ? <Square /> : <Play />}
            {t(autoRefresh ? 'ui.containers.pauseRefresh' : 'ui.containers.autoRefresh')}
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            title={t('ui.common.refresh')}
            aria-label={t('ui.common.refresh')}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw className={query.isFetching ? 'animate-spin' : undefined} />
          </Button>
        </div>
      </div>

      {query.error ? (
        <div className="p-4">
          <QueryErrorAlert error={query.error} onRetry={query.refetch} />
        </div>
      ) : query.isPending ? (
        <LoadingState />
      ) : !allRows.length ? (
        <EmptyState compact title={t('ui.containers.noProcesses')} />
      ) : !rows.length ? (
        <EmptyState compact illustration="search" title={t('ui.common.noMatch')} />
      ) : (
        <Table
          aria-label={t('ui.containers.processes')}
          containerClassName="min-h-0 flex-1 overflow-auto bg-card"
          className="border-separate border-spacing-0 [&_tbody_tr_td]:border-b [&_tbody_tr_td]:border-border [&_tbody_tr:last-child_td]:border-b-0"
        >
          <TableHeader>
            <TableRow>
              {titles.map((title, index) => {
                const upper = title.toUpperCase()
                const numeric = NUMERIC_COLUMNS.has(upper)
                const command = COMMAND_COLUMNS.has(upper)
                const activeSort = sort?.col === index ? sort.dir : null
                return (
                  <TableHead
                    key={`${title}-${index}`}
                    className={cn(
                      'sticky top-0 z-10 border-b bg-surface-subtle px-3 whitespace-nowrap first:pl-4 last:pr-4',
                      numeric && 'text-right',
                      command && 'w-full min-w-64'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(index)}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground',
                        activeSort && 'text-foreground'
                      )}
                    >
                      <span>{title}</span>
                      {activeSort === 'asc' ? (
                        <ArrowUp className="size-3" aria-hidden />
                      ) : activeSort === 'desc' ? (
                        <ArrowDown className="size-3" aria-hidden />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-40" aria-hidden />
                      )}
                    </button>
                  </TableHead>
                )
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((cells, rowIndex) => (
              <TableRow key={rowIndex} className="group/row h-10">
                {titles.map((title, colIndex) => {
                  const upper = title.toUpperCase()
                  const numeric = NUMERIC_COLUMNS.has(upper)
                  const command = COMMAND_COLUMNS.has(upper)
                  return (
                    <TableCell
                      key={colIndex}
                      className={cn(
                        'px-3 py-2 first:pl-4 last:pr-4',
                        numeric && 'text-right whitespace-nowrap',
                        command && 'max-w-0'
                      )}
                    >
                      {formatCell(title, cells[colIndex], t('ui.common.copy'))}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
