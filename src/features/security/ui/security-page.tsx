import { MISSING_VALUE } from '@/shared/lib/format'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { severities, labels } from '@/features/security/model/findings'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { FileUp, ScanLine, RefreshCw } from 'lucide-react'
import { useImages } from '@/features/images/api/use-images'
import { commands, SECURITY_SCAN_PAGE_DEFAULT as pageSize, type VulnerabilityScanSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import {
  PageShell,
  PageContent,
  PageToolbar,
  ToolbarButton,
  RefreshButton,
  FilterSelect,
  SearchInput,
  StatCard,
  StatusLabel,
  ToneBadge,
  EmptyState,
} from '@/shared/components'
import { shortDigest, imageRefLabel } from '@/shared/lib/docker-image-ref'
import { getErrorMessage, translateErrorCode } from '@/shared/lib/errors'
import { cardShell } from '@/shared/styles/variants'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Card } from '@/shared/ui/card'
import { Switch } from '@/shared/ui/switch'
import { ListPagination } from '@/shared/components/list-pagination'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableText } from '@/shared/components/table'
import { scannerName } from '@/features/security/model/scanner'
import { SecurityImagePicker } from '@/features/security/ui/security-image-picker'
import { SecurityPolicyForm } from '@/features/security/ui/security-policy-form'
import { ScanBadges } from '@/features/security/ui/report-dialog'
import { useReportActions, useSecurityScanHistory } from '@/features/security/ui/use-reports'

function ScanFailure({ scan }: { scan: VulnerabilityScanSummary }) {
  const { t } = useTranslation()
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>{t('ui.common.details')}</PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-(--available-width) p-3">
        <PopoverTitle>{t('ui.security.failed')}</PopoverTitle>
        <p className="max-h-60 overflow-auto text-xs wrap-anywhere whitespace-pre-wrap select-text">
          {scan.error_detail ? translateErrorCode(scan.error_detail) : scan.image_ref}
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
  const [imageRef, setImageRef] = useState('')
  const [status, setStatus] = useState('all')
  const [latest, setLatest] = useState(false)
  const history = useSecurityScanHistory(envId, {
    offset,
    severity: severity === 'all' ? null : severity,
    image_ref: imageRef.trim() || null,
    status: status === 'all' ? null : status,
    latest_per_image: latest,
  })
  const filtered = offset > 0 || severity !== 'all' || !!imageRef.trim() || status !== 'all' || latest
  const { view, choose, runScan, dialogs, uploading, scanning } = useReportActions(envId)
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
                  onClick={() => runScan({ imageRef: ref })}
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
                label={t(labels[key])}
                value={overview.data ? overview.data[`${key}_count`] : MISSING_VALUE}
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">{t('ui.security.history')}</h2>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Switch
                size="sm"
                aria-label={t('ui.security.latestPerImage')}
                checked={latest}
                onCheckedChange={(checked) => {
                  setLatest(checked)
                  if (checked && status === 'failed') setStatus('all')
                  setOffset(0)
                }}
              />
              {t('ui.security.latestPerImage')}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              pageSearch
              size="sm"
              className="min-w-44 flex-1"
              placeholder={t('ui.security.searchImage')}
              value={imageRef}
              onChange={(value) => {
                setImageRef(value)
                setOffset(0)
              }}
            />
            <FilterSelect
              label={t('ui.security.status')}
              value={status}
              onValueChange={(value) => {
                setStatus(value)
                if (value === 'failed') setLatest(false)
                setOffset(0)
              }}
              options={[
                { value: 'all', label: t('ui.security.allStatuses') },
                { value: 'completed', label: t('ui.security.completed') },
                { value: 'failed', label: t('ui.security.failed') },
              ]}
            />
            <FilterSelect
              label={t('ui.security.severity')}
              value={severity}
              onValueChange={(value) => {
                setSeverity(value)
                setOffset(0)
              }}
              options={[
                { value: 'all', label: t('ui.security.allSeverities') },
                ...severities.map(([value]) => ({ value, label: t(labels[value]) })),
              ]}
            />
          </div>
          {history.data && (
            <Card className={cardShell}>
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
                          <TableText value={scan.image_ref} className="font-mono text-xs font-medium" />
                          <div
                            className="font-mono text-xs text-muted-foreground"
                            title={scan.image_digest ?? undefined}
                          >
                            {scan.image_digest && shortDigest(scan.image_digest)}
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
                        <TableCell>{formatDateTimeString(scan.scanned_at)}</TableCell>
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
                                onClick={() => runScan({ imageRef: scan.image_ref })}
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
                  illustration={filtered ? 'search' : 'security'}
                  title={t(filtered ? 'ui.security.noMatches' : 'ui.security.empty')}
                  description={filtered ? undefined : t(emptyHint)}
                />
              )}
            </Card>
          )}
          {history.data && history.data.total > pageSize && (
            <ListPagination
              label={t('ui.nav.security')}
              previousText={t('ui.activity.prev')}
              nextText={t('ui.activity.next')}
              offset={offset}
              total={history.data.total}
              pageSize={pageSize}
              onPage={setOffset}
            />
          )}
        </section>
      </PageContent>
      {dialogs}
    </PageShell>
  )
}
