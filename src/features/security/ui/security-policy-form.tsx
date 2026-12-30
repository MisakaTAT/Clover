import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Loader2, ScanLine, ShieldCheck } from 'lucide-react'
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
import { surfaceCard } from '@/shared/styles/variants'
import { scanCapabilities, scannerName } from '@/features/security/model/scanner'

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

export function SecurityPolicyForm({ policy, scanners }: { policy: SecurityPolicy; scanners?: ScannerAvailability }) {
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
      setDraft(policyFields(updated))
      if (updated.preferred_scanner !== policy.preferred_scanner) {
        await client.invalidateQueries({ queryKey: qk.securityScanners(envId) })
      }
      toast.success(t('ui.security.saved'))
    },
  })
  const busy = save.isPending
  const capabilities = scanners && scanCapabilities(engine, scanners)
  return (
    <form
      className={`@container overflow-hidden ${surfaceCard}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (dirty && !busy) save.mutate()
      }}
    >
      <fieldset
        disabled={busy}
        className="grid min-w-0 divide-y @3xl:grid-cols-[2fr_3fr] @3xl:divide-x @3xl:divide-y-0"
      >
        <section className="min-w-0 space-y-2 px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold">
              <ScanLine aria-hidden className="size-4 text-muted-foreground" />
              {t('ui.security.engine')}
            </h2>
            <FilterSelect
              className="w-36"
              disabled={busy}
              label={t('ui.security.engine')}
              value={engine}
              onValueChange={(engine) => setDraft({ ...draft, engine })}
              options={[
                { value: 'auto', label: t('ui.security.auto') },
                { value: 'trivy', label: 'Trivy' },
                { value: 'grype', label: 'Grype' },
              ]}
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {engine === 'auto'
              ? t('ui.security.autoHint')
              : t(capabilities?.manual === false ? 'ui.security.engineUnavailable' : 'ui.security.engineHint', {
                  engine: scannerName(engine),
                })}
          </p>
          <label
            className="flex w-fit cursor-pointer items-center gap-2 pt-1 text-compact"
            title={t('ui.security.ignoreHint')}
          >
            <Checkbox checked={ignore} disabled={busy} onCheckedChange={(ignore) => setDraft({ ...draft, ignore })} />
            {t('ui.security.ignore')}
          </label>
          {ignore && <p className="motion-enter pl-6 text-xs text-muted-foreground">{t('ui.security.ignoreHint')}</p>}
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
          <div className="mt-2 text-xs leading-5 text-muted-foreground">
            <p>{t('ui.security.hint')}</p>
            <p>{t('ui.security.blockHint')}</p>
          </div>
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
            {capabilities?.onUpdate === false && (
              <p className="mt-1.5 text-xs leading-5 text-amber-700 dark:text-amber-400">
                {t('ui.security.prepareReport')}
              </p>
            )}
          </Expandable>
        </section>
      </fieldset>
      <Expandable open={dirty}>
        <div className="flex items-center gap-2 border-t bg-surface-subtle px-4 py-2.5">
          <span className="mr-auto text-xs text-muted-foreground">{t('ui.security.unsaved')}</span>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setDraft(initial)}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" size="sm" disabled={busy || !dirty}>
            {busy && <Loader2 className="animate-spin" />}
            {t('ui.common.save')}
          </Button>
        </div>
      </Expandable>
    </form>
  )
}
