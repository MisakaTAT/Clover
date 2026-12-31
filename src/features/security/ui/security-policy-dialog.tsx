import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Loader2, ScanLine, ShieldCheck, Settings2 } from 'lucide-react'
import { commands, type SecurityPolicy, type ScannerAvailability } from '@/types/app-bindings'
import { captureEnvironment } from '@/shared/api/environment-session'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { FilterSelect, toast } from '@/shared/components'
import { Expandable } from '@/shared/components/expandable'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { scannerName, scannerRuntime } from '@/features/security/model/scanner'

function policyFields(policy: SecurityPolicy) {
  return {
    enabled: policy.safe_pull_enabled,
    level: policy.block_severity,
    critical: String(policy.max_critical),
    high: String(policy.max_high ?? ''),
    engine: policy.preferred_scanner,
    ignore: policy.ignore_unfixed,
  }
}

interface SecurityPolicyDialogProps {
  policy: SecurityPolicy
  scanners?: ScannerAvailability
  close: () => void
}

export function SecurityPolicyDialog({ policy, scanners, close }: SecurityPolicyDialogProps) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const envId = policy.environment_id
  const initial = policyFields(policy)
  const [draft, setDraft] = useState(initial)
  const { enabled, level, critical, high, engine, ignore } = draft
  const includeHigh = level === 'high'
  const dirty =
    enabled !== initial.enabled ||
    engine !== initial.engine ||
    ignore !== initial.ignore ||
    (enabled && (level !== initial.level || critical !== initial.critical || (includeHigh && high !== initial.high)))
  const save = useInvalidatingMutation({
    onMutate: () => captureEnvironment(client, envId),
    mutationFn: () =>
      commands.updateSecurityPolicy(envId, {
        safe_pull_enabled: enabled,
        block_severity: enabled ? level : policy.block_severity,
        max_critical: enabled ? Number(critical) : policy.max_critical,
        max_high: enabled && includeHigh ? (high === '' ? null : Number(high)) : policy.max_high,
        preferred_scanner: engine,
        ignore_unfixed: ignore,
      }),
    onSuccess: async (updated, _, current) => {
      if (!current()) return
      await client.cancelQueries({ queryKey: qk.securityPolicy(envId) })
      if (!current()) return
      client.setQueryData(qk.securityPolicy(envId), updated)
      if (updated.preferred_scanner !== policy.preferred_scanner) {
        await client.invalidateQueries({ queryKey: qk.securityScanners(envId) })
      }
      toast.success(t('ui.security.saved'))
      close()
    },
  })
  const busy = save.isPending
  const active = scanners?.active_scanner
  const runtimes = scanners && [
    { name: 'trivy', status: t(scanners.trivy_cli ? 'ui.security.detected' : 'ui.security.notDetected') },
    { name: 'grype', status: t(scanners.grype_cli ? 'ui.security.detected' : 'ui.security.notDetected') },
  ]
  if (runtimes && scanners.docker_fallback && policy.preferred_scanner !== 'grype') {
    runtimes.push({ name: 'docker-trivy', status: t('ui.security.fallback') })
  }
  return (
    <StandardDialog
      open
      title={t('ui.security.settings')}
      icon={Settings2}
      disableClose={busy}
      onOpenChange={close}
      bodyClassName="p-0"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form="security-policy-form" disabled={busy || !dirty}>
            {busy && <Loader2 className="animate-spin" />}
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <form
        id="security-policy-form"
        className="text-sm"
        onSubmit={(event) => {
          event.preventDefault()
          if (dirty && !busy) save.mutate()
        }}
      >
        <fieldset disabled={busy} className="min-w-0 divide-y">
          <section className="min-w-0 space-y-2 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-semibold">
                <ScanLine aria-hidden className="size-4 text-muted-foreground" />
                {t('ui.security.engine')}
              </h2>
              <Select
                value={engine}
                disabled={busy}
                onValueChange={(value) => {
                  if (value) setDraft({ ...draft, engine: value })
                }}
              >
                <SelectTrigger className="min-w-44" aria-label={t('ui.security.engine')}>
                  <SelectValue>{() => (engine === 'auto' ? t('ui.security.auto') : scannerName(engine))}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end" alignItemWithTrigger={false} className="w-auto min-w-60">
                  <SelectItem value="auto">{t('ui.security.auto')}</SelectItem>
                  <SelectItem value="trivy">Trivy</SelectItem>
                  <SelectItem value="grype">Grype</SelectItem>
                  {runtimes && (
                    <>
                      <SelectSeparator />
                      <dl className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-2 px-2 py-2 text-xs text-muted-foreground">
                        {runtimes.map(({ name, status }) => (
                          <div key={name} className="contents">
                            <dt>{scannerRuntime(name)}</dt>
                            <dd className="text-right">{name === active ? t('ui.security.current') : status}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  )}
                </SelectContent>
              </Select>
            </div>
            {scanners && (
              <p className="text-xs leading-5 text-muted-foreground">
                {active
                  ? t('ui.security.currentEngine', { engine: scannerRuntime(active) })
                  : t('ui.security.importOnly')}
                {active === 'docker-trivy' && <span className="block">{t('ui.security.dockerHint')}</span>}
              </p>
            )}
            <label className="flex w-fit cursor-pointer items-center gap-2 pt-1 text-compact">
              <Checkbox checked={ignore} disabled={busy} onCheckedChange={(ignore) => setDraft({ ...draft, ignore })} />
              {t('ui.security.ignore')}
            </label>
          </section>
          <section className="min-w-0 px-4 py-3.5">
            <div className="flex min-h-7 items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-semibold">
                <ShieldCheck aria-hidden className={enabled ? 'size-4 text-primary' : 'size-4 text-muted-foreground'} />
                {t('ui.security.protection')}
              </h2>
              <Switch
                aria-label={t('ui.security.protection')}
                checked={enabled}
                disabled={busy}
                onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
              />
            </div>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">{t('ui.security.blockHint')}</p>
            <Expandable open={enabled}>
              <div className="-mx-1 flex flex-wrap items-end gap-3 px-1 pt-3 pb-1">
                <div className="grid flex-1 basis-40 gap-1.5 text-xs font-medium">
                  {t('ui.security.block')}
                  <FilterSelect
                    size="default"
                    className="w-full"
                    disabled={busy || !enabled}
                    label={t('ui.security.block')}
                    value={level}
                    onValueChange={(level) => setDraft({ ...draft, level })}
                    options={[
                      { value: 'critical', label: t('ui.security.criticalOnly') },
                      { value: 'high', label: t('ui.security.criticalAndHigh') },
                    ]}
                  />
                </div>
                <label className="grid flex-1 basis-28 gap-1.5 text-xs font-medium">
                  {t('ui.security.maxCritical')}
                  <Input
                    type="number"
                    min={0}
                    max={4294967295}
                    required
                    disabled={!enabled}
                    placeholder="0"
                    className="tabular-nums"
                    value={critical}
                    onChange={(event) => setDraft({ ...draft, critical: event.target.value })}
                  />
                </label>
                {includeHigh && (
                  <label className="motion-enter grid flex-1 basis-28 gap-1.5 text-xs font-medium">
                    {t('ui.security.maxHigh')}
                    <Input
                      type="number"
                      min={0}
                      max={4294967295}
                      placeholder={t('ui.security.zeroDefault')}
                      className="tabular-nums"
                      disabled={!enabled}
                      value={high}
                      onChange={(event) => setDraft({ ...draft, high: event.target.value })}
                    />
                  </label>
                )}
              </div>
              {scanners && !active && (
                <p className="mt-1.5 text-xs leading-5 text-warning-foreground">{t('ui.security.prepareReport')}</p>
              )}
            </Expandable>
          </section>
        </fieldset>
      </form>
    </StandardDialog>
  )
}
