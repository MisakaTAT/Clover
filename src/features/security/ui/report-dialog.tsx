import { MISSING_VALUE } from '@/shared/lib/format'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { compact, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { commands, type VulnerabilityScanSummary, type VulnerabilityFinding } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage, openExternalUrl } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { LoadingState, DataTable, SearchInput, ToneBadge, type ColumnDef } from '@/shared/components'
import { Switch } from '@/shared/ui/switch'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/shared/ui/dialog'
import { scannerName } from '@/features/security/model/scanner'
import {
  advisoryUrl,
  filterFindings,
  labels,
  tones,
  colors,
  levels,
  type SeverityFilter,
} from '@/features/security/model/findings'

export function ScanBadges({ scan, onView }: { scan: VulnerabilityScanSummary; onView: () => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      title={t('ui.security.view')}
      onClick={onView}
      className="inline-flex max-w-full cursor-pointer flex-wrap gap-1 rounded-lg text-xs font-medium tabular-nums"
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
  // A report can contain multiple matches with the same package, target and CVE.
  // Keep their original positions in this immutable scan when filtering or sorting.
  const findings = report.data?.findings
  const findingIds = useMemo(() => new Map(findings?.map((item, index) => [item, String(index)])), [findings])
  const rows = useMemo(() => filterFindings(findings ?? [], level, query, fixed), [findings, level, query, fixed])
  const summary = report.data?.summary
  const columns = useMemo<ColumnDef<VulnerabilityFinding>[]>(
    () => [
      {
        id: 'severity',
        header: t('ui.security.severity'),
        ...compact('severity'),
        enableHiding: false,
        cell: ({ row }) => (
          <ToneBadge tone={tones[row.original.severity]} dot>
            {t(labels[row.original.severity])}
          </ToneBadge>
        ),
      },
      {
        accessorKey: 'cve_id',
        header: t('ui.security.id'),
        ...compact('cve'),
        enableHiding: false,
        cell: ({ row }) => {
          const finding = row.original
          const url = advisoryUrl(finding)
          return url ? (
            <button
              type="button"
              title={url}
              className="inline-flex max-w-full cursor-pointer items-center gap-1 font-mono text-primary hover:underline"
              onClick={() => void openExternalUrl(url)}
            >
              <span className="truncate">{finding.cve_id}</span>
              <ExternalLink aria-hidden className="size-3 shrink-0 opacity-75" />
            </button>
          ) : (
            <span className="font-mono">{finding.cve_id}</span>
          )
        },
      },
      {
        accessorKey: 'package_name',
        header: t('ui.security.package'),
        ...flex(144, 1),
        enableHiding: false,
        cell: ({ row }) => (
          <TableText
            value={row.original.package_name}
            className="font-mono"
            title={[row.original.package_name, row.original.target].filter(Boolean).join(' · ')}
          />
        ),
      },
      {
        accessorKey: 'installed_version',
        header: t('ui.security.installed'),
        ...compact('version'),
        cell: ({ row }) => (
          <span className="font-mono" title={row.original.installed_version}>
            {row.original.installed_version}
          </span>
        ),
      },
      {
        accessorKey: 'fixed_version',
        header: t('ui.security.fixed'),
        ...compact('version'),
        cell: ({ row }) =>
          row.original.fixed_version ? (
            <span className="font-mono" title={row.original.fixed_version}>
              {row.original.fixed_version}
            </span>
          ) : (
            MISSING_VALUE
          ),
      },
      {
        accessorKey: 'title',
        ...flex(224, 3),
        header: t('ui.security.title'),
        cell: ({ row }) => (
          <span className="line-clamp-3 whitespace-normal" title={row.original.title ?? undefined}>
            {row.original.title || MISSING_VALUE}
          </span>
        ),
      },
    ],
    [t]
  )
  const controls = useResourceTable('findings', columns)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="flex h-[min(85vh,680px)] max-h-[85vh] flex-col overflow-hidden sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t('ui.security.report')}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
            {summary && (
              <>
                <code className="mr-auto wrap-anywhere text-foreground">{summary.image_ref}</code>
                <span>{scannerName(summary.scanner)}</span>
                <time dateTime={summary.scanned_at} className="tabular-nums">
                  {formatDateTimeString(summary.scanned_at)}
                </time>
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {report.isPending && <LoadingState />}
        {report.error && <p role="alert">{getErrorMessage(report.error)}</p>}
        {report.data && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(['all', ...levels] as const).map((v) => (
                <Button
                  key={v}
                  size="sm"
                  className="rounded-full tabular-nums"
                  aria-pressed={level === v}
                  variant={level === v ? 'default' : 'outline'}
                  onClick={() => {
                    setLevel(v)
                    setLimit(100)
                  }}
                >
                  {t(labels[v])} {v === 'all' ? report.data.findings.length : report.data.summary[`${v}_count`]}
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
              <div className="ml-auto">
                <ColumnSettings {...controls} />
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <DataTable
                label={t('ui.security.report')}
                getRowId={(finding) => findingIds.get(finding)!}
                {...controls}
                rowLimit={limit}
                data={rows}
                className="flex-auto rounded-lg border"
                tableClassName="text-xs"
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
