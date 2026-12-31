import { MISSING_VALUE } from '@/shared/lib/format'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { severities, labels, colors } from '@/features/security/model/findings'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { CircleAlert, FileText, FileUp, ScanLine, RefreshCw, Settings2 } from 'lucide-react'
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
  ToolbarFilters,
  StatusLabel,
  ToneBadge,
  DataTable,
  type ColumnDef,
} from '@/shared/components'
import { shortDigest, imageRefLabel } from '@/shared/lib/docker-image-ref'
import { translateErrorCode } from '@/shared/lib/errors'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Switch } from '@/shared/ui/switch'
import { ListPagination } from '@/shared/components/list-pagination'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { actions, compact, flex, TableText, ColumnSettings } from '@/shared/components/data-table'
import { DropdownMenuContent, DropdownMenuItem } from '@/shared/ui/dropdown-menu'
import { useResourceTable } from '@/features/resources/model/use-resource-table'
import { RowMenu, RowMenuTrigger } from '@/features/resources/ui/row-actions'
import { scannerName, scannerRuntime } from '@/features/security/model/scanner'
import { SecurityImagePicker } from '@/features/security/ui/security-image-picker'
import { SecurityPolicyDialog } from '@/features/security/ui/security-policy-dialog'
import { ScanBadges } from '@/features/security/ui/report-dialog'
import { useReportActions, useSecurityScanHistory } from '@/features/security/ui/use-reports'

function scanId(scan: VulnerabilityScanSummary) {
  return scan.id
}

export function SecurityPage({ envId }: { envId: string }) {
  const { t } = useTranslation()
  const images = useImages(envId)
  const { view, choose, runScan, dialogs, uploading, scanning } = useReportActions(envId)
  const [failure, setFailure] = useState<VulnerabilityScanSummary | null>(null)
  const columns = useMemo<ColumnDef<VulnerabilityScanSummary>[]>(
    () => [
      {
        accessorKey: 'image_ref',
        ...flex(168, 3),
        enableHiding: false,
        header: t('ui.security.image'),
        cell: ({ row }) => (
          <TableText value={row.original.image_ref} className="font-mono font-medium text-foreground" />
        ),
      },
      {
        accessorKey: 'image_digest',
        ...compact('id'),
        header: 'ID',
        cell: ({ row }) => {
          const digest = row.original.image_digest
          return digest ? <TableText className="font-mono" value={shortDigest(digest)} title={digest} /> : MISSING_VALUE
        },
      },
      {
        id: 'security',
        ...flex(224, 2),
        header: 'CVE',
        cell: ({ row }) =>
          row.original.status === 'completed' ? (
            <ScanBadges scan={row.original} onView={() => view(row.id)} />
          ) : (
            <button
              type="button"
              className="cursor-pointer"
              title={t('ui.common.details')}
              onClick={() => setFailure(row.original)}
            >
              <ToneBadge tone="danger">{t('ui.security.failed')}</ToneBadge>
            </button>
          ),
      },
      {
        accessorKey: 'scanner',
        ...flex(108),
        header: t('ui.security.source'),
        cell: ({ row }) => <TableText value={scannerName(row.original.scanner)} />,
      },
      {
        accessorKey: 'scanned_at',
        ...flex(168),
        header: t('ui.security.time'),
        cell: ({ row }) => <TableText value={formatDateTimeString(row.original.scanned_at)} />,
      },
      {
        id: 'actions',
        ...actions(1),
        header: t('ui.common.actions'),
        cell: ({ row }) => <RowMenuTrigger id={row.id} />,
      },
    ],
    [t, view]
  )
  const controls = useResourceTable('security', columns)
  const sort = controls.view.sorting[0]
  const [offset, setOffset] = useState(0)
  const sortKey = sort ? sort.id + (sort.desc ? '-desc' : '-asc') : ''
  const [previousSort, setPreviousSort] = useState(sortKey)
  if (previousSort !== sortKey) {
    setPreviousSort(sortKey)
    setOffset(0)
  }
  const [severity, setSeverity] = useState('all')
  const [imageRef, setImageRef] = useState('')
  const [status, setStatus] = useState('all')
  const [latest, setLatest] = useState(false)
  const history = useSecurityScanHistory(envId, {
    offset,
    sort,
    severity: severity === 'all' ? null : severity,
    image_ref: imageRef.trim() || null,
    status: status === 'all' ? null : status,
    latest_per_image: latest,
  })
  const filtered = offset > 0 || severity !== 'all' || !!imageRef.trim() || status !== 'all' || latest
  const policy = useQuery({ queryKey: qk.securityPolicy(envId), queryFn: () => commands.getSecurityPolicy(envId) })
  const scanners = useQuery({
    queryKey: qk.securityScanners(envId),
    queryFn: () => commands.scannerAvailability(envId),
  })
  const overview = useQuery({
    queryKey: qk.securityOverview(envId),
    queryFn: () => commands.getVulnerabilityScanOverview(envId),
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [selected, setSelected] = useState('')
  const refs = useMemo(() => new Map(images.data?.map((image) => [imageRefLabel(image), image.id])), [images.data])
  const reports = history.data?.items ?? []
  const ref = refs.has(selected) ? selected : (refs.keys().next().value ?? '')
  const active = scanners.data?.active_scanner
  const emptyHint = !refs.size ? 'ui.security.noImages' : active ? 'ui.security.emptyHint' : 'ui.security.importHint'
  const queries = [policy, scanners, overview, images, history]
  const error = queries.find((q) => q.error)?.error

  function selectSeverity(value: string) {
    setSeverity(value === severity ? 'all' : value)
    setOffset(0)
  }

  return (
    <PageShell>
      <PageToolbar
        right={
          <>
            {scanners.data && (
              <StatusLabel tone={active ? 'success' : 'muted'}>
                {active ? scannerRuntime(active) : t('ui.security.importOnly')}
              </StatusLabel>
            )}
            {policy.data && (
              <StatusLabel tone={policy.data.safe_pull_enabled ? 'success' : 'muted'}>
                Safe-Pull {t(policy.data.safe_pull_enabled ? 'ui.common.enabled' : 'ui.common.disabled')}
              </StatusLabel>
            )}
            <ToolbarButton
              icon={Settings2}
              label={t('ui.security.settings')}
              disabled={!policy.data}
              onClick={() => setSettingsOpen(true)}
            />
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
          <>
            <ColumnSettings {...controls} />
            <RefreshButton
              busy={queries.some((q) => q.isFetching)}
              onClick={() => queries.forEach((q) => void q.refetch())}
            />
          </>
        }
      >
        <SecurityImagePicker images={refs} value={ref} loading={images.isPending} onSelect={setSelected} />
      </PageToolbar>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2">
        <ToolbarFilters label={t('ui.security.overview')}>
          <Button variant="ghost" size="sm" aria-pressed={severity === 'all'} onClick={() => selectSeverity('all')}>
            {t('ui.security.all')}
          </Button>
          {severities.map((key) => (
            <Button
              key={key}
              variant="ghost"
              size="sm"
              title={t('ui.security.latestReports')}
              aria-pressed={severity === key}
              onClick={() => selectSeverity(key)}
            >
              {t(labels[key])}
              <span className={'rounded px-1.5 text-xs tabular-nums ' + colors[key]}>
                {overview.data ? overview.data[`${key}_count`] : MISSING_VALUE}
              </span>
            </Button>
          ))}
        </ToolbarFilters>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label
            className="mr-1 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
            title={t('ui.security.latestPerImage')}
          >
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
            {t('ui.security.latestOnly')}
          </label>
          <SearchInput
            pageSearch
            size="sm"
            className="w-56"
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
        </div>
      </div>
      <PageContent bleed loading={!error && queries.some((q) => q.isPending)} busy={history.isPlaceholderData}>
        <RowMenu
          key={offset}
          data={reports}
          getRowId={scanId}
          renderActions={(scan) => (
            <DropdownMenuContent align="end" className="w-auto min-w-40">
              {scan.status === 'completed' ? (
                <DropdownMenuItem onClick={() => view(scan.id)}>
                  <FileText />
                  {t('ui.security.view')}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => setFailure(scan)}>
                  <CircleAlert />
                  {t('ui.common.details')}
                </DropdownMenuItem>
              )}
              {active && (
                <DropdownMenuItem
                  disabled={scanning || scanners.isFetching || !refs.has(scan.image_ref)}
                  onClick={() => runScan({ imageRef: scan.image_ref })}
                >
                  <RefreshCw />
                  {t('ui.security.rescan')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                disabled={uploading || !refs.has(scan.image_ref)}
                onClick={() => choose(scan.image_ref)}
              >
                <FileUp />
                {t('ui.security.import')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          )}
        >
          <DataTable
            {...controls}
            manualSorting
            label={t('ui.security.history')}
            data={reports}
            getRowId={scanId}
            error={error}
            empty={{
              illustration: filtered ? 'search' : 'security',
              title: t(filtered ? 'ui.security.noMatches' : 'ui.security.empty'),
              description: filtered ? undefined : t(emptyHint),
            }}
          />
        </RowMenu>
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
      </PageContent>
      <DialogPresence>
        {settingsOpen && policy.data && (
          <SecurityPolicyDialog policy={policy.data} scanners={scanners.data} close={() => setSettingsOpen(false)} />
        )}
      </DialogPresence>
      <DialogPresence>
        {failure && (
          <StandardDialog open icon={CircleAlert} title={t('ui.security.failed')} onOpenChange={() => setFailure(null)}>
            <p className="font-mono text-xs wrap-anywhere select-text">{failure.image_ref}</p>
            {failure.error_detail && (
              <p className="mt-2 max-h-60 overflow-auto text-xs wrap-anywhere whitespace-pre-wrap select-text">
                {translateErrorCode(failure.error_detail)}
              </p>
            )}
          </StandardDialog>
        )}
      </DialogPresence>
      {dialogs}
    </PageShell>
  )
}
