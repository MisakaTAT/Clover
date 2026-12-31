import { MISSING_VALUE } from '@/shared/lib/format'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { compact, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { useMemo, useState } from 'react'
import { ExternalLink, ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { commands, type VulnerabilityScanSummary, type VulnerabilityFinding } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { openExternalUrl } from '@/shared/lib/errors'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { Button } from '@/shared/ui/button'
import { LoadingState, DataTable, SearchInput, ToneBadge, type ColumnDef } from '@/shared/components'
import { Switch } from '@/shared/ui/switch'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { scannerName } from '@/features/security/model/scanner'
import {
  advisoryUrl,
  filterFindings,
  labels,
  tones,
  colors,
  levels,
  severities,
  type SeverityFilter,
} from '@/features/security/model/findings'

interface ScanBadgesProps {
  scan: VulnerabilityScanSummary
  onView: () => void
  compact?: boolean
}

export function ScanBadges({ scan, onView, compact = false }: ScanBadgesProps) {
  const { t } = useTranslation()
  const populated = levels.filter((level) => scan[`${level}_count`] > 0)
  const full = scan.unknown_count > 0 ? levels : severities
  const badges = compact || !populated.length ? populated : full
  const visible = compact ? badges.slice(0, 2) : badges
  const hidden = badges.slice(visible.length)
  const layout = compact ? 'text-2xs' : 'flex-wrap text-xs'
  const badgeClass = compact ? 'truncate p-1' : 'min-w-11 p-1 text-center'
  const describe = (level: (typeof levels)[number]) => t(labels[level]) + ' ' + scan[`${level}_count`]
  return (
    <button
      type="button"
      title={t('ui.security.view')}
      onClick={onView}
      className={`inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg font-medium tabular-nums ${layout}`}
    >
      {badges.length === 0 && <ToneBadge tone="success">{t('ui.security.noFindings')}</ToneBadge>}
      {visible.map((level) => {
        const count = scan[`${level}_count`]
        const color = count ? colors[level] : 'bg-muted/60 text-muted-foreground'
        return (
          <span key={level} title={describe(level)} className={`rounded-md ${badgeClass} ${color}`}>
            {level[0].toUpperCase()} {count}
          </span>
        )
      })}
      {hidden.length > 0 && (
        <span
          className="shrink-0 rounded-md bg-muted px-1.5 py-1 text-muted-foreground"
          title={hidden.map(describe).join(' · ')}
        >
          +{hidden.length}
        </span>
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
              className="inline-flex max-w-full cursor-pointer items-center gap-1 font-mono font-medium text-primary hover:underline"
              onClick={() => void openExternalUrl(url)}
            >
              <span className="truncate">{finding.cve_id}</span>
              <ExternalLink aria-hidden className="size-3 shrink-0 opacity-75" />
            </button>
          ) : (
            <span className="font-mono font-medium text-foreground">{finding.cve_id}</span>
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
            className="font-mono font-medium text-foreground"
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
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={t('ui.security.report')}
      icon={ShieldAlert}
      widthClassName="w-[min(1024px,94vw)]"
      heightClassName="h-[min(85vh,680px)] max-h-[85vh]"
      bodyClassName="flex flex-col gap-3 overflow-hidden"
    >
      {summary && (
        <div className="flex shrink-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <code className="mr-auto wrap-anywhere text-foreground">{summary.image_ref}</code>
          <span>{scannerName(summary.scanner)}</span>
          <time dateTime={summary.scanned_at} className="tabular-nums">
            {formatDateTimeString(summary.scanned_at)}
          </time>
        </div>
      )}
      {report.isPending && <LoadingState />}
      {report.error && (
        <QueryErrorAlert error={report.error} busy={report.isFetching} onRetry={() => void report.refetch()} />
      )}
      {report.data && (
        <>
          <div className="flex shrink-0 flex-wrap gap-1.5">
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
          <div className="flex shrink-0 flex-wrap items-center gap-4">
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
    </StandardDialog>
  )
}
