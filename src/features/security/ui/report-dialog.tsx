import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { commands, type VulnerabilityScanSummary, type VulnerabilityFinding } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Button } from '@/shared/ui/button'
import { LoadingState, DataTable, SearchInput, ToneBadge, type ColumnDef } from '@/shared/components'
import { Switch } from '@/shared/ui/switch'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/shared/ui/dialog'
import { advisoryUrl, filterFindings, levels, type SeverityFilter } from '@/features/security/model/findings'

const labels = {
  all: 'ui.security.all',
  critical: 'ui.security.critical',
  high: 'ui.security.high',
  medium: 'ui.security.medium',
  low: 'ui.security.low',
  unknown: 'ui.security.unknown',
} as const
const tones = { critical: 'danger', high: 'warning', medium: 'pending', low: 'info', unknown: 'muted' } as const
const colors = {
  critical: 'bg-red-500/15 text-red-700 dark:text-red-300',
  high: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  unknown: 'bg-muted text-muted-foreground',
}

export function ScanBadges({ scan, onView }: { scan: VulnerabilityScanSummary; onView: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      title={t('ui.security.view')}
      onClick={onView}
      className="inline-flex gap-1 rounded-lg text-xs font-medium tabular-nums hover:ring-2 hover:ring-ring/30"
    >
      {levels.map((level) =>
        level === 'unknown' && !scan.unknown_count ? null : (
          <span key={level} title={t(labels[level])} className={`rounded-md px-1.5 py-1 ${colors[level]}`}>
            {level[0].toUpperCase()} {scan[`${level}_count`]}
          </span>
        )
      )}
    </button>
  )
}

export function ReportDialog({ envId, scanId, close }: { envId: string; scanId: string; close: () => void }) {
  const { t } = useTranslation()
  const [level, setLevel] = useState<SeverityFilter>('all')
  const [query, setQuery] = useState('')
  const [fixed, setFixed] = useState(false)
  const [limit, setLimit] = useState(100)
  const report = useQuery({
    queryKey: qk.securityReport(envId, scanId),
    queryFn: () => commands.getVulnerabilityScanDetail(envId, scanId),
  })
  const rows = useMemo(
    () => filterFindings(report.data?.findings ?? [], level, query, fixed),
    [report.data, level, query, fixed]
  )
  const summary = report.data?.summary
  const columns: ColumnDef<VulnerabilityFinding>[] = [
    {
      accessorKey: 'cve_id',
      header: t('ui.security.id'),
      meta: { width: '10.5rem' },
      cell: ({ row }) => {
        const finding = row.original
        const url = advisoryUrl(finding)
        return url ? (
          <button
            type="button"
            title={url}
            className="font-medium text-primary hover:underline"
            onClick={() => void openUrl(url).catch(toastAppError)}
          >
            {finding.cve_id}
          </button>
        ) : (
          finding.cve_id
        )
      },
    },
    {
      accessorKey: 'package_name',
      header: t('ui.security.package'),
      meta: { width: '9rem' },
      cell: ({ row }) => (
        <span title={row.original.target ?? row.original.package_name}>{row.original.package_name}</span>
      ),
    },
    {
      accessorKey: 'installed_version',
      header: t('ui.security.installed'),
      meta: { width: '8rem' },
      cell: ({ row }) => <span title={row.original.installed_version}>{row.original.installed_version}</span>,
    },
    {
      accessorKey: 'fixed_version',
      header: t('ui.security.fixed'),
      meta: { width: '8rem' },
      cell: ({ row }) => (
        <span title={row.original.fixed_version ?? undefined}>{row.original.fixed_version || '—'}</span>
      ),
    },
    {
      accessorKey: 'severity',
      header: t('ui.security.severity'),
      meta: { width: '7.5rem' },
      cell: ({ row }) => (
        <ToneBadge tone={tones[row.original.severity]} dot>
          {t(labels[row.original.severity])}
        </ToneBadge>
      ),
    },
    {
      accessorKey: 'title',
      header: t('ui.security.title'),
      cell: ({ row }) => (
        <span className="line-clamp-3 whitespace-normal" title={row.original.title ?? undefined}>
          {row.original.title || '—'}
        </span>
      ),
    },
  ]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t('ui.security.report')}</DialogTitle>
          <DialogDescription className="break-all">
            {summary && `${summary.image_ref} · ${summary.scanner} · ${new Date(summary.scanned_at).toLocaleString()}`}
          </DialogDescription>
        </DialogHeader>
        {report.isPending && <LoadingState className="min-h-32" />}
        {report.error && <p role="alert">{getErrorMessage(report.error)}</p>}
        {summary && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(['all', ...levels] as const).map((v) => (
                <Button
                  key={v}
                  size="sm"
                  className="rounded-full"
                  aria-pressed={level === v}
                  variant={level === v ? 'default' : 'outline'}
                  onClick={() => {
                    setLevel(v)
                    setLimit(100)
                  }}
                >
                  {t(labels[v])} {v === 'all' ? report.data?.findings.length : summary[`${v}_count`]}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <SearchInput
                className="min-w-48 flex-1"
                placeholder={t('ui.security.search')}
                value={query}
                onChange={(value) => {
                  setQuery(value)
                  setLimit(100)
                }}
              />
              <label className="flex items-center gap-2">
                <Switch
                  checked={fixed}
                  onCheckedChange={(value) => {
                    setFixed(value)
                    setLimit(100)
                  }}
                />
                {t('ui.security.fixedOnly')}
              </label>
            </div>
            <div className="flex min-h-0 flex-col">
              <DataTable
                columns={columns}
                data={rows.slice(0, limit)}
                className="flex-auto rounded-lg border"
                tableClassName="min-w-[960px] text-xs"
                empty={{ compact: true, illustration: 'search', title: t('ui.security.noMatches') }}
              />
              {rows.length > limit && (
                <Button variant="outline" className="mt-3" onClick={() => setLimit(limit + 100)}>
                  {t('ui.security.more')}
                </Button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
