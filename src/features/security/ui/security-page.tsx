import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { FileUp, ScanLine, OctagonAlert, TriangleAlert, CircleAlert, Info, RefreshCw } from 'lucide-react'
import { useImages } from '@/features/images/api/use-images'
import { commands, type VulnerabilityScanSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import {
  PageShell,
  PageContent,
  PageToolbar,
  ToolbarButton,
  RefreshButton,
  FilterSelect,
  StatCard,
  StatusLabel,
  ToneBadge,
  EmptyState,
} from '@/shared/components'
import { imageRefLabel } from '@/shared/lib/docker-image-ref'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/shared/ui/pagination'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableText } from '@/shared/components/table'
import { scannerName } from '@/features/security/model/scanner'
import { SecurityImagePicker } from '@/features/security/ui/security-image-picker'
import { SecurityPolicyForm } from '@/features/security/ui/security-policy-form'
import { ScanBadges } from '@/features/security/ui/report-dialog'
import { useReports } from '@/features/security/ui/use-reports'

const severities = [
  ['critical', 'danger', OctagonAlert],
  ['high', 'warning', TriangleAlert],
  ['medium', 'info', CircleAlert],
  ['low', 'default', Info],
] as const

function ScanFailure({ scan }: { scan: VulnerabilityScanSummary }) {
  const { t } = useTranslation()
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>{t('ui.common.details')}</PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-(--available-width) p-3">
        <PopoverTitle>{t('ui.security.failed')}</PopoverTitle>
        <p className="max-h-60 overflow-auto text-xs wrap-anywhere whitespace-pre-wrap select-text">
          {scan.error_detail || scan.image_ref}
        </p>
      </PopoverContent>
    </Popover>
  )
}

export function SecurityPage({ envId }: { envId: string }) {
  const { t } = useTranslation()
  const images = useImages(envId)
  const [offset, setOffset] = useState(0)
  const [severity, setSeverity] = useState('all')
  const { history, view, choose, runScan, dialogs, uploading, scanning, pageSize } = useReports(
    envId,
    offset,
    severity,
    false
  )
  const policy = useQuery({ queryKey: qk.securityPolicy(envId), queryFn: () => commands.getSecurityPolicy(envId) })
  const scanners = useQuery({
    queryKey: qk.securityScanners(envId),
    queryFn: () => commands.scannerAvailability(envId),
  })
  const overview = useQuery({
    queryKey: qk.securityOverview(envId),
    queryFn: () => commands.getVulnerabilityScanOverview(envId),
  })
  const [selected, setSelected] = useState('')
  const refs = useMemo(() => new Map(images.data?.map((image) => [imageRefLabel(image), image.id])), [images.data])
  const reports = history.data?.items
  const ref = refs.has(selected) ? selected : (refs.keys().next().value ?? '')
  const active = scanners.data?.active_scanner
  const emptyHint = !refs.size ? 'ui.security.noImages' : active ? 'ui.security.emptyHint' : 'ui.security.importHint'
  const queries = [policy, scanners, overview, images, history]
  const error = queries.find((q) => q.error)?.error
  return (
    <PageShell>
      <PageToolbar
        right={
          <>
            {scanners.data && (
              <StatusLabel tone={active ? 'success' : 'muted'}>
                {active ? t('ui.security.currentEngine', { engine: scannerName(active) }) : t('ui.security.importOnly')}
              </StatusLabel>
            )}
            <ButtonGroup aria-label={t('ui.security.image')}>
              {active && (
                <ToolbarButton
                  icon={ScanLine}
                  label={t('ui.security.scan')}
                  busy={scanning}
                  disabled={!ref || scanning || scanners.isFetching}
                  onClick={() => runScan(ref)}
                />
              )}
              <ToolbarButton
                icon={FileUp}
                label={t('ui.security.import')}
                title={t('ui.security.importHint')}
                busy={uploading}
                disabled={!ref || uploading}
                onClick={() => choose(ref)}
              />
            </ButtonGroup>
          </>
        }
        tools={
          <RefreshButton
            busy={queries.some((q) => q.isFetching)}
            onClick={() => queries.forEach((q) => void q.refetch())}
          />
        }
      >
        <SecurityImagePicker images={refs} value={ref} loading={images.isPending} onSelect={setSelected} />
      </PageToolbar>
      <PageContent loading={!error && queries.some((q) => q.isPending)} innerClassName="@container space-y-4 text-sm">
        {error && (
          <p role="alert" className="wrap-anywhere text-destructive">
            {getErrorMessage(error)}
          </p>
        )}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="font-semibold">{t('ui.security.overview')}</h2>
            <p className="text-xs text-muted-foreground">{t('ui.security.latestReports')}</p>
          </div>
          <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
            {severities.map(([key, tone, icon]) => (
              <StatCard
                key={key}
                icon={icon}
                tone={tone}
                label={t(`ui.security.${key}`)}
                value={overview.data ? overview.data[`${key}_count`] : '—'}
                className={severity === key ? 'ring-1 ring-primary' : undefined}
                onClick={() => {
                  setSeverity(severity === key ? 'all' : key)
                  setOffset(0)
                }}
              />
            ))}
          </div>
        </section>
        {policy.data && (
          <SecurityPolicyForm key={policy.data.updated_at} policy={policy.data} scanners={scanners.data} />
        )}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">{t('ui.security.history')}</h2>
            <FilterSelect
              label={t('ui.security.severity')}
              value={severity}
              onValueChange={(value) => {
                setSeverity(value)
                setOffset(0)
              }}
              options={[
                { value: 'all', label: t('ui.security.allSeverities') },
                ...severities.map(([value]) => ({ value, label: t(`ui.security.${value}`) })),
              ]}
            />
          </div>
          {history.data && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {reports?.length ? (
                <Table aria-label={t('ui.security.history')}>
                  <TableHeader className="bg-surface-subtle text-xs">
                    <TableRow>
                      <TableHead className="min-w-52">{t('ui.security.image')}</TableHead>
                      <TableHead className="w-60 min-w-44">CVE</TableHead>
                      <TableHead className="w-36">{t('ui.security.source')}</TableHead>
                      <TableHead className="w-48">{t('ui.security.time')}</TableHead>
                      <TableHead pinned className="w-px">
                        {t('ui.common.actions')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {reports.map((scan) => (
                      <TableRow key={scan.id} className="tabular-nums">
                        <TableCell className="max-w-0">
                          <TableText value={scan.image_ref} className="font-medium" />
                          <div
                            className="font-mono text-xs text-muted-foreground"
                            title={scan.image_digest ?? undefined}
                          >
                            {scan.image_digest?.replace('sha256:', '').slice(0, 12)}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-0">
                          {scan.status === 'completed' ? (
                            <ScanBadges scan={scan} onView={() => view(scan.id)} />
                          ) : (
                            <ToneBadge tone="danger">{t('ui.security.failed')}</ToneBadge>
                          )}
                        </TableCell>
                        <TableCell>{scannerName(scan.scanner)}</TableCell>
                        <TableCell>{new Date(scan.scanned_at).toLocaleString()}</TableCell>
                        <TableCell pinned>
                          <div className="flex items-center justify-end gap-1">
                            {scan.status === 'completed' ? (
                              <Button variant="outline" size="sm" onClick={() => view(scan.id)}>
                                {t('ui.security.view')}
                              </Button>
                            ) : (
                              <ScanFailure scan={scan} />
                            )}
                            {active && (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                title={t('ui.security.rescan')}
                                aria-label={t('ui.security.rescan') + ' · ' + scan.image_ref}
                                disabled={scanning || scanners.isFetching || !refs.has(scan.image_ref)}
                                onClick={() => runScan(scan.image_ref)}
                              >
                                <RefreshCw />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title={t('ui.security.import')}
                              aria-label={t('ui.security.import') + ' · ' + scan.image_ref}
                              disabled={uploading || !refs.has(scan.image_ref)}
                              onClick={() => choose(scan.image_ref)}
                            >
                              <FileUp />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <EmptyState
                  compact
                  illustration={history.data.total || severity !== 'all' ? 'search' : 'security'}
                  title={t(history.data.total || severity !== 'all' ? 'ui.security.noMatches' : 'ui.security.empty')}
                  description={history.data.total || severity !== 'all' ? undefined : t(emptyHint)}
                />
              )}
            </div>
          )}
          {history.data && history.data.total > pageSize && (
            <footer className="flex items-center justify-between gap-3 border-t px-1 py-2 text-xs text-muted-foreground tabular-nums">
              <span>
                {Math.min(offset + 1, history.data.total)}–{Math.min(offset + pageSize, history.data.total)} /{' '}
                {history.data.total}
              </span>
              <Pagination className="mx-0 w-auto" aria-label={t('ui.nav.activity')}>
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      text={t('ui.activity.prev')}
                      aria-disabled={offset === 0}
                      tabIndex={offset === 0 ? -1 : 0}
                      className="h-7 text-xs aria-disabled:pointer-events-none aria-disabled:opacity-40"
                      onClick={() => offset > 0 && setOffset(Math.max(0, offset - pageSize))}
                    />
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationLink size="sm" isActive>
                      {Math.floor(offset / pageSize) + 1}
                    </PaginationLink>
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext
                      text={t('ui.activity.next')}
                      aria-disabled={offset + pageSize >= history.data.total}
                      tabIndex={offset + pageSize >= history.data.total ? -1 : 0}
                      className="h-7 text-xs aria-disabled:pointer-events-none aria-disabled:opacity-40"
                      onClick={() => offset + pageSize < history.data.total && setOffset(offset + pageSize)}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </footer>
          )}
        </section>
      </PageContent>
      {dialogs}
    </PageShell>
  )
}
