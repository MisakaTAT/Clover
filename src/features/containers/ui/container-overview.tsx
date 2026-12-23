import { DialogPresence } from '@/shared/components/dialog-presence'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ArrowLeftRight, Check, Copy, Eye, EyeOff } from 'lucide-react'
import type { Environment } from '@/features/environments/model/environment-schema'
import { ForwardDialog } from '@/features/port-forward/ui/forward-dialog'
import { type ContainerDetail } from '@/types/app-bindings'
import { toastAppError } from '@/shared/lib/errors'
import { environmentPath } from '@/shared/lib/app-router'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { isSensitive, splitEntry } from '@/features/containers/lib/container-workbench'

function formatTimestamp(raw: string) {
  if (!raw || raw.startsWith('0001-')) return '—'
  return formatDateTimeString(raw)
}

function formatArgs(args: string[]) {
  if (!args.length) return '—'
  return args.map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(' ')
}

function SectionCard({
  title,
  count,
  action,
  className,
  children,
}: {
  title: string
  count?: number
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn('flex min-w-0 flex-col rounded-xl border border-border bg-card p-5', className)}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
          {count != null && count > 0 && <span className="text-xs text-muted-foreground tabular-nums">{count}</span>}
        </div>
        {action}
      </div>
      <div className="mt-3 min-w-0">{children}</div>
    </section>
  )
}

export function Overview({
  d,
  environment,
  stackId,
}: {
  d: ContainerDetail
  environment: Environment
  stackId?: string
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const [reveal, setReveal] = useState(false)
  const [copiedId, setCopiedId] = useState(false)
  const [forwardPort, setForwardPort] = useState<number>()
  const hasSensitiveEnv = d.env.some((entry) => isSensitive(splitEntry(entry).key))
  const labelEntries = Object.entries(d.labels)

  const resourceSummary =
    [d.cpu_quota_cores ? `${d.cpu_quota_cores} CPU` : null, d.memory_mb ? `${d.memory_mb} MB` : null]
      .filter(Boolean)
      .join(' · ') || '—'

  const healthTone =
    d.health_status === 'healthy'
      ? 'text-emerald-700 dark:text-emerald-400'
      : d.health_status === 'unhealthy'
        ? 'text-destructive'
        : 'text-foreground'

  const runtimeSpecs: Array<[string, string, boolean?]> = [
    [t('ui.workbench.hostname'), d.hostname || '—', true],
    [t('ui.terminal.execUser'), d.user || '—', true],
    [t('ui.workbench.directory'), d.working_dir || '—', true],
    [
      `${t('ui.run.tty')} / ${t('ui.run.stdin')}`,
      `${t(d.tty ? 'ui.common.enabled' : 'ui.common.disabled')} · ${t(d.open_stdin ? 'ui.common.enabled' : 'ui.common.disabled')}`,
    ],
    [t('ui.run.cpuShares'), d.cpu_shares ? String(d.cpu_shares) : '—', true],
    [t('ui.run.cpuQuota'), d.cpu_quota_cores ? String(d.cpu_quota_cores) : '—', true],
    [t('ui.run.memoryLimit'), d.memory_mb ? `${d.memory_mb} MB` : '—', true],
    [t('ui.run.privileged'), t(d.privileged ? 'ui.common.enabled' : 'ui.common.disabled')],
    [t('ui.workbench.finished'), formatTimestamp(d.finished_at), true],
  ]

  return (
    <div className="space-y-4 bg-background p-4 text-sm">
      <DialogPresence>
        {forwardPort && (
          <ForwardDialog
            initial={{ environment_id: environment.id, container_id: d.id, container_port: forwardPort }}
            onClose={() => setForwardPort(undefined)}
          />
        )}
      </DialogPresence>
      {/* Summary Strip */}
      <dl className="grid grid-cols-2 divide-y divide-border rounded-xl border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="min-w-0 px-5 py-3.5 tabular-nums">
          <dt className="text-xs text-muted-foreground">{t('ui.run.policy')}</dt>
          <dd className="mt-1 truncate text-sm font-semibold text-foreground">{d.restart_policy || '—'}</dd>
          <dd
            className={cn(
              'mt-0.5 truncate text-xs',
              d.restart_count > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
            )}
          >
            {t('ui.workbench.restarts')} {d.restart_count}
          </dd>
        </div>

        <div className="min-w-0 px-5 py-3.5 tabular-nums">
          <dt className="text-xs text-muted-foreground">{t('ui.workbench.started')}</dt>
          <dd className="mt-1 truncate text-sm font-semibold text-foreground">{formatTimestamp(d.started_at)}</dd>
          <dd className="mt-0.5 truncate text-xs text-muted-foreground">
            {t('ui.common.created')} {formatTimestamp(d.created_at)}
          </dd>
        </div>

        <div className="min-w-0 px-5 py-3.5 tabular-nums">
          <dt className="text-xs text-muted-foreground">
            {t('ui.run.cpuQuota')} / {t('ui.run.memoryLimit')}
          </dt>
          <dd className="mt-1 truncate text-sm font-semibold text-foreground">{resourceSummary}</dd>
          <dd
            className={cn(
              'mt-0.5 truncate text-xs',
              d.privileged ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
            )}
          >
            {t('ui.run.privileged')} {t(d.privileged ? 'ui.common.enabled' : 'ui.common.disabled')}
          </dd>
        </div>

        <div className="min-w-0 px-5 py-3.5">
          <dt className="text-xs text-muted-foreground">{t('ui.workbench.health')}</dt>
          <dd className={cn('mt-1 truncate text-sm font-semibold', healthTone)}>{d.health_status || '—'}</dd>
          <dd className="mt-0.5 truncate text-xs text-muted-foreground">
            {t('ui.workbench.platform')} {d.platform || '—'}
          </dd>
        </div>
      </dl>

      {/* Main Asymmetric Bento: Runtime & Execution vs Network / Ports / Mounts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard title={t('ui.workbench.runtime')} className="xl:col-span-5">
          <div className="space-y-2.5 rounded-lg border border-border/70 bg-muted/25 p-3 text-xs">
            <div className="min-w-0">
              <div className="text-[11px] text-muted-foreground">{t('ui.run.cmdTitle')}</div>
              <div className="mt-0.5 font-mono break-all text-foreground select-text">{formatArgs(d.command)}</div>
            </div>
            <div className="min-w-0 border-t border-border/60 pt-2">
              <div className="text-[11px] text-muted-foreground">{t('ui.run.entrypointTitle')}</div>
              <div className="mt-0.5 font-mono break-all text-foreground select-text">{formatArgs(d.entrypoint)}</div>
            </div>
          </div>

          <dl className="mt-2 divide-y divide-border text-xs">
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">ID</dt>
              <dd className="flex min-w-0 items-center gap-1 font-mono text-foreground tabular-nums">
                <span className="truncate select-all" title={d.id}>
                  {d.id.slice(0, 12)}
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className="text-muted-foreground"
                  aria-label={t('ui.containers.copyId')}
                  title={t('ui.containers.copyId')}
                  onBlur={() => setCopiedId(false)}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(d.id)
                      setCopiedId(true)
                    } catch (error) {
                      toastAppError(error)
                    }
                  }}
                >
                  {copiedId ? <Check /> : <Copy />}
                </Button>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">{t('ui.containers.colImage')}</dt>
              <dd
                className="min-w-0 truncate text-right font-mono text-foreground select-text"
                title={d.image_id || d.image}
              >
                {d.image || d.image_id || '—'}
              </dd>
            </div>
            {d.stack && (
              <div className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-muted-foreground">{t('ui.nav.stacks')}</dt>
                <dd className="min-w-0 truncate text-right">
                  <button
                    type="button"
                    className="truncate font-medium text-foreground transition-colors hover:text-primary hover:underline"
                    title={d.stack}
                    onClick={() =>
                      navigate(
                        stackId
                          ? environmentPath(environment.id, 'stacks', stackId)
                          : environmentPath(environment.id, 'stacks')
                      )
                    }
                  >
                    {d.stack}
                  </button>
                </dd>
              </div>
            )}
            {runtimeSpecs.map(([label, value, mono]) => (
              <div className="flex items-baseline justify-between gap-4 py-2.5" key={label}>
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd
                  title={value !== '—' ? value : undefined}
                  className={cn(
                    'min-w-0 truncate text-right text-foreground select-text',
                    mono && 'font-mono tabular-nums'
                  )}
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </SectionCard>

        <div className="flex min-w-0 flex-col gap-4 xl:col-span-7">
          <SectionCard title={t('ui.containers.colPorts')} count={d.ports.length}>
            {d.ports.length === 0 ? (
              <p className="text-xs text-muted-foreground">—</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {d.ports.map((p, i) => {
                  return (
                    <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0" key={i}>
                      <span className="min-w-0 truncate font-mono tabular-nums select-text">
                        {p.host_port && (
                          <>
                            <span className="text-muted-foreground">{p.host_ip || '*'}:</span>
                            <span className="font-medium text-foreground">{p.host_port}</span>
                            <span className="mx-1.5 text-muted-foreground">→</span>
                          </>
                        )}
                        <span className="font-medium text-foreground">{p.container_port}</span>
                        <span className="text-muted-foreground">/{p.protocol}</span>
                      </span>
                      {environment.connection.kind === 'ssh' && d.state === 'running' && p.protocol === 'tcp' && (
                        <Button variant="outline" size="xs" onClick={() => setForwardPort(p.container_port)}>
                          <ArrowLeftRight />
                          {t('ui.workbench.forward')}
                        </Button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </SectionCard>

          <SectionCard title={t('ui.networks.title')} count={d.networks.length}>
            {d.networks.length === 0 ? (
              <p className="text-xs text-muted-foreground">—</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {d.networks.map((n) => (
                  <div
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0"
                    key={n.name}
                  >
                    <span className="font-medium text-foreground select-text">{n.name}</span>
                    <span className="font-mono text-foreground tabular-nums select-text">
                      {[n.ipv4_address, n.ipv6_address].filter(Boolean).join(' / ') || '—'}
                      {n.gateway && <span className="text-muted-foreground"> → {n.gateway}</span>}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard title={t('ui.workbench.mounts')} count={d.mounts.length} className="flex-1">
            {d.mounts.length === 0 ? (
              <p className="text-xs text-muted-foreground">—</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {d.mounts.map((m, i) => (
                  <div className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0" key={i}>
                    <div className="flex min-w-0 flex-1 items-baseline gap-3">
                      <span className="w-12 shrink-0 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                        {m.kind}
                      </span>
                      <div className="min-w-0 flex-1 font-mono break-all select-text">
                        <span className="text-muted-foreground">{m.name || m.source || '—'}</span>
                        <span className="mx-1.5 text-muted-foreground/60">→</span>
                        <span className="text-foreground">{m.destination}</span>
                      </div>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 font-mono text-[11px] uppercase',
                        m.read_only ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
                      )}
                    >
                      {m.read_only ? 'ro' : 'rw'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      </div>

      {/* Environment Variables & Labels */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SectionCard
          title={t('ui.run.envTitle')}
          count={d.env.length}
          className="xl:col-span-7"
          action={
            hasSensitiveEnv && (
              <Button size="xs" variant="outline" aria-pressed={reveal} onClick={() => setReveal(!reveal)}>
                {reveal ? <EyeOff /> : <Eye />}
                {reveal ? t('ui.workbench.hide') : t('ui.workbench.reveal')}
              </Button>
            )
          }
        >
          {d.env.length === 0 ? (
            <p className="text-xs text-muted-foreground">—</p>
          ) : (
            <div className="max-h-80 divide-y divide-border/70 overflow-y-auto font-mono text-xs select-text">
              {d.env.map((entry, i) => {
                const { key, value } = splitEntry(entry)
                const masked = isSensitive(key) && !reveal
                return (
                  <div className="py-2 break-all first:pt-0 last:pb-0" key={i}>
                    <span className="font-medium text-foreground">{key}</span>
                    <span className="text-muted-foreground">=</span>
                    <span className={masked ? 'tracking-wider text-muted-foreground' : 'text-muted-foreground'}>
                      {masked ? '••••••••' : value}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </SectionCard>

        <SectionCard title={t('ui.common.labels')} count={labelEntries.length} className="xl:col-span-5">
          {labelEntries.length === 0 ? (
            <p className="text-xs text-muted-foreground">—</p>
          ) : (
            <div className="max-h-80 divide-y divide-border/70 overflow-y-auto font-mono text-xs select-text">
              {labelEntries.map(([key, value]) => (
                <div className="py-2 break-all first:pt-0 last:pb-0" key={key}>
                  <div className="text-[11px] text-muted-foreground">{key}</div>
                  <div className="mt-0.5 text-foreground">{value || '—'}</div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  )
}
