import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { FileUp, ShieldAlert, OctagonAlert, TriangleAlert, CircleAlert, Info } from 'lucide-react'
import { useImages } from '@/features/images/api/use-images'
import { commands, type SecurityPolicy, type VulnerabilityScanSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import {
  PageShell,
  PageContent,
  PageToolbar,
  ToolbarButton,
  RefreshButton,
  FilterSelect,
  StatCard,
  EmptyState,
} from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { imageRefLabel } from '@/shared/lib/docker-image-ref'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableText } from '@/shared/components/table'
import { ScanBadges } from '@/features/security/ui/report-dialog'
import { useReports } from '@/features/security/ui/use-reports'

const severities = [
  ['critical', 'danger', OctagonAlert],
  ['high', 'warning', TriangleAlert],
  ['medium', 'info', CircleAlert],
  ['low', 'default', Info],
] as const

function latestReports(scans: VulnerabilityScanSummary[]) {
  const latest = new Map<string, VulnerabilityScanSummary>()
  for (const scan of scans) {
    if (scan.status !== 'completed') continue
    const existing = latest.get(scan.image_ref)
    if (!existing || Date.parse(scan.scanned_at) > Date.parse(existing.scanned_at)) latest.set(scan.image_ref, scan)
  }
  return Array.from(latest.values())
}

function PolicyForm({ policy }: { policy: SecurityPolicy }) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(policy.safe_pull_enabled)
  const [level, setLevel] = useState(policy.block_severity)
  const [critical, setCritical] = useState(String(policy.max_critical))
  const [high, setHigh] = useState(String(policy.max_high ?? ''))
  const [scanner, setScanner] = useState(policy.preferred_scanner)
  const [ignore, setIgnore] = useState(policy.ignore_unfixed)
  const save = useInvalidatingMutation({
    mutationFn: () =>
      commands.updateSecurityPolicy(policy.environment_id, {
        safe_pull_enabled: enabled,
        block_severity: level,
        max_critical: Number(critical),
        max_high: high === '' ? null : Number(high),
        preferred_scanner: scanner,
        ignore_unfixed: ignore,
      }),
    invalidate: [qk.securityPolicy(policy.environment_id)],
    onSuccess: () => {
      toast.success(t('ui.security.saved'))
    },
  })
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <fieldset disabled={save.isPending} className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-4">
          <label className="flex items-center gap-3 font-semibold">
            <Switch checked={enabled} onCheckedChange={setEnabled} />
            Safe-Pull
          </label>
          <Button type="submit">{t('ui.common.save')}</Button>
        </div>
        <p className="max-w-4xl text-xs leading-relaxed text-muted-foreground">{t('ui.security.hint')}</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="grid gap-1.5">
            {t('ui.security.block')}
            <FilterSelect
              size="default"
              className="w-full"
              disabled={save.isPending}
              label={t('ui.security.block')}
              value={level}
              onValueChange={setLevel}
              options={[
                { value: 'critical', label: t('ui.security.critical') },
                { value: 'high', label: t('ui.security.critical') + ' + ' + t('ui.security.high') },
              ]}
            />
          </label>
          <label className="grid gap-1.5">
            {t('ui.security.maxCritical')}
            <Input
              type="number"
              min={0}
              max={4294967295}
              required
              value={critical}
              onChange={(e) => setCritical(e.target.value)}
            />
          </label>
          <label className="grid gap-1.5">
            {t('ui.security.maxHigh')}
            <Input
              type="number"
              min={0}
              max={4294967295}
              placeholder="0"
              disabled={level !== 'high'}
              value={high}
              onChange={(e) => setHigh(e.target.value)}
            />
          </label>
          <label className="grid gap-1.5">
            {t('ui.security.source')}
            <FilterSelect
              size="default"
              className="w-full"
              disabled={save.isPending}
              label={t('ui.security.source')}
              value={scanner}
              onValueChange={setScanner}
              options={[
                { value: 'auto', label: t('ui.security.auto') },
                { value: 'trivy', label: 'Trivy' },
                { value: 'grype', label: 'Grype' },
              ]}
            />
          </label>
        </div>
        <label className="flex w-fit items-center gap-2">
          <Switch checked={ignore} onCheckedChange={setIgnore} />
          {t('ui.security.ignore')}
        </label>
      </fieldset>
    </form>
  )
}

export function SecurityPage({ envId }: { envId: string }) {
  const { t } = useTranslation()
  const images = useImages(envId)
  const { history, view, choose, runScan, dialogs, uploading, scanning } = useReports(envId)
  const policy = useQuery({ queryKey: qk.securityPolicy(envId), queryFn: () => commands.getSecurityPolicy(envId) })
  const scanners = useQuery({
    queryKey: qk.securityScanners(envId),
    queryFn: () => commands.scannerAvailability(envId),
  })
  const [selected, setSelected] = useState('')
  const refs = Array.from(new Set(images.data?.map(imageRefLabel)))
  const [severity, setSeverity] = useState('all')
  const latest = useMemo(() => latestReports(history.data ?? []), [history.data])
  const reports = history.data?.filter(
    (scan) =>
      severity === 'all' ||
      severities.some(([key]) => key === severity && scan.status === 'completed' && scan[`${key}_count`] > 0)
  )
  const ref = refs.includes(selected) ? selected : (refs[0] ?? '')
  const queries = [policy, scanners, images, history]
  const error = queries.find((q) => q.error)?.error
  return (
    <PageShell>
      <PageToolbar
        right={
          <>
            <FilterSelect
              size="default"
              label={t('ui.security.image')}
              className="max-w-80 min-w-40 flex-1 @max-4xl:max-w-56 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
              value={ref}
              placeholder={t(images.isPending ? 'ui.security.image' : 'ui.images.empty')}
              disabled={!refs.length}
              onValueChange={setSelected}
              options={refs.map((item) => ({ value: item, label: item }))}
            />
            <ButtonGroup aria-label={t('ui.security.image')}>
              {scanners.data?.active_scanner && (
                <ToolbarButton
                  icon={ShieldAlert}
                  label={t('ui.security.scan')}
                  busy={scanning}
                  disabled={!ref || scanning}
                  onClick={() => runScan(ref)}
                />
              )}
              <ToolbarButton
                icon={FileUp}
                label={t('ui.security.import')}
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
        {scanners.data && (
          <span className="text-xs text-muted-foreground">
            {t('ui.security.scanner')} · {scanners.data.active_scanner ?? t('ui.security.importOnly')}
          </span>
        )}
        <FilterSelect
          size="default"
          label={t('ui.security.severity')}
          value={severity}
          onValueChange={setSeverity}
          options={[
            { value: 'all', label: t('ui.security.severity') + ' · ' + t('ui.security.all') },
            ...severities.map(([value]) => ({ value, label: t(`ui.security.${value}`) })),
          ]}
        />
      </PageToolbar>
      <PageContent loading={!error && queries.some((q) => q.isPending)} innerClassName="space-y-5 text-sm">
        {error && (
          <p role="alert" className="text-destructive">
            {getErrorMessage(error)}
          </p>
        )}
        <section className="space-y-3">
          <h2 className="text-xs font-medium text-muted-foreground">{t('ui.security.latestReports')}</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {severities.map(([key, tone, icon]) => (
              <StatCard
                key={key}
                icon={icon}
                tone={tone}
                label={t(`ui.security.${key}`)}
                value={latest.length ? latest.reduce((sum, scan) => sum + scan[`${key}_count`], 0) : '—'}
                className={severity === key ? 'ring-1 ring-primary' : undefined}
                onClick={() => setSeverity(severity === key ? 'all' : key)}
              />
            ))}
          </div>
        </section>
        <section className="space-y-3">
          <h2 className="font-semibold">{t('ui.security.history')}</h2>
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <Table aria-label={t('ui.security.history')}>
              <TableHeader className="bg-surface-subtle text-xs">
                <TableRow>
                  <TableHead className="min-w-52">{t('ui.security.image')}</TableHead>
                  <TableHead className="w-60 min-w-44">CVE</TableHead>
                  <TableHead className="w-28">{t('ui.security.scanner')}</TableHead>
                  <TableHead className="w-48">{t('ui.security.time')}</TableHead>
                  <TableHead pinned className="w-px">
                    {t('ui.common.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reports?.map((scan) => (
                  <TableRow key={scan.id} className="tabular-nums">
                    <TableCell className="max-w-0">
                      <TableText value={scan.image_ref} className="font-medium" />
                      <div className="font-mono text-xs text-muted-foreground" title={scan.image_digest ?? undefined}>
                        {scan.image_digest?.replace('sha256:', '').slice(0, 12)}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-0">
                      {scan.status === 'completed' ? (
                        <ScanBadges scan={scan} onView={() => view(scan.id)} />
                      ) : (
                        <TableText value={scan.error_detail || scan.status} />
                      )}
                    </TableCell>
                    <TableCell className="capitalize">{scan.scanner}</TableCell>
                    <TableCell>{new Date(scan.scanned_at).toLocaleString()}</TableCell>
                    <TableCell pinned>
                      <Button variant="outline" size="sm" onClick={() => view(scan.id)}>
                        {t('ui.security.view')}
                      </Button>
                      {scanners.data?.active_scanner && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={scanning || !refs.includes(scan.image_ref)}
                          onClick={() => runScan(scan.image_ref)}
                        >
                          {t('ui.security.rescan')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={uploading || !refs.includes(scan.image_ref)}
                        onClick={() => choose(scan.image_ref)}
                      >
                        {t('ui.security.import')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {reports?.length === 0 && (
              <EmptyState
                compact
                illustration={history.data?.length ? 'search' : 'security'}
                title={t(history.data?.length ? 'ui.security.noMatches' : 'ui.security.empty')}
              />
            )}
          </div>
        </section>
        {policy.data && <PolicyForm key={policy.data.updated_at} policy={policy.data} />}
      </PageContent>
      {dialogs}
    </PageShell>
  )
}
