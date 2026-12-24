import { SearchInput } from '@/shared/components/search-input'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { useLocation } from 'wouter'
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  HardDrive,
  Tags,
  Terminal,
  Variable,
  type LucideIcon,
} from 'lucide-react'
import { ImageIcon, NetworkIcon } from '@/shared/lib/resource-icons'
import type { Environment } from '@/features/environments/model/environment-schema'
import { ForwardDialog } from '@/features/port-forward/ui/forward-dialog'
import { commands, type ContainerDetail } from '@/types/app-bindings'
import { toastAppError } from '@/shared/lib/errors'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { formatBytes } from '@/shared/lib/format'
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

function Section({
  title,
  icon: Icon,
  count,
  matched,
  action,
  children,
}: {
  title: string
  icon: LucideIcon
  count?: number
  matched?: number
  action?: ReactNode
  children: ReactNode
}) {
  if (count === 0) return null
  return (
    <section className="min-w-0 py-3 first:pt-0 last:pb-0">
      <div className="mb-2 flex min-h-6 flex-wrap items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold">{title}</h2>
        {count != null && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {matched != null && matched + ' / '}
            {count}
          </span>
        )}
        {action && <div className="ml-auto flex items-center gap-1">{action}</div>}
      </div>
      {count == null ? (
        children
      ) : (
        <div
          className="max-h-[150px] overflow-y-auto"
          role="region"
          aria-label={title}
          key={matched == null ? 'all' : 'filtered'}
        >
          {children}
        </div>
      )}
    </section>
  )
}

function MetadataSection({ kind, entries }: { kind: 'env' | 'labels'; entries: { key: string; value: string }[] }) {
  const { t } = useTranslation()
  const [reveal, setReveal] = useState(false)
  const [search, setSearch] = useState('')
  const env = kind === 'env'
  const searchable = entries.length > (env ? 6 : 3)
  const query = searchable ? search.trim().toLowerCase() : ''
  const hasSensitive = env && entries.some(({ key }) => isSensitive(key))
  const masked = (key: string) => env && !reveal && isSensitive(key)
  const visible = query
    ? entries.filter(
        ({ key, value }) => key.toLowerCase().includes(query) || (!masked(key) && value.toLowerCase().includes(query))
      )
    : entries
  const toggleLabel = t(reveal ? 'ui.workbench.hide' : 'ui.workbench.reveal')
  return (
    <Section
      icon={env ? Variable : Tags}
      title={t(env ? 'ui.run.envTitle' : 'ui.common.labels')}
      count={entries.length}
      matched={query ? visible.length : undefined}
      action={
        (searchable || hasSensitive) && (
          <>
            {hasSensitive && (
              <Button
                size={searchable ? 'icon-sm' : 'xs'}
                variant="ghost"
                aria-label={toggleLabel}
                title={toggleLabel}
                aria-pressed={reveal}
                onClick={() => setReveal(!reveal)}
              >
                {reveal ? <EyeOff /> : <Eye />}
                {!searchable && toggleLabel}
              </Button>
            )}
            {searchable && (
              <SearchInput
                className="w-36"
                size="sm"
                inputClassName="text-xs"
                value={search}
                onChange={setSearch}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSearch('')
                }}
              />
            )}
          </>
        )
      }
    >
      <div
        className={cn(
          'font-mono text-xs leading-5 select-text',
          env ? 'space-y-1.5' : 'space-y-3',
          searchable && 'min-h-[150px]'
        )}
      >
        {!visible.length && <p className="font-sans text-muted-foreground">{t('ui.common.noMatch')}</p>}
        {visible.map(({ key, value }, index) =>
          env ? (
            <div className="wrap-anywhere" key={index}>
              <span className="font-medium">{key}</span>
              <span className="text-muted-foreground">={masked(key) ? '••••••••' : value}</span>
            </div>
          ) : (
            <div className="wrap-anywhere" key={key}>
              <div className="text-[11px] text-muted-foreground">{key}</div>
              <div className="mt-0.5">{value || '—'}</div>
            </div>
          )
        )}
      </div>
    </Section>
  )
}

export function Overview({ d, environment }: { d: ContainerDetail; environment: Environment }) {
  const stacks = useQuery({
    queryKey: qk.stacks(environment.id),
    queryFn: () => commands.listStacks(environment.id),
    enabled: !!d.stack && environment.capabilities.host_shell,
  })
  const stackId = stacks.data?.find((stack) => stack.name === d.stack)?.id
  const { t } = useTranslation()
  const [location, navigate] = useLocation()
  const params = usePageParams()
  const openResource = (section: 'networks' | 'volumes', name: string) =>
    navigate(linkedDetailPath(environment.id, section, name, location, params))
  const [copiedId, setCopiedId] = useState(false)
  const [forwardPort, setForwardPort] = useState<number>()

  const healthTone =
    d.health_status === 'healthy'
      ? 'text-emerald-700 dark:text-emerald-400'
      : d.health_status === 'unhealthy'
        ? 'text-destructive'
        : 'text-foreground'

  const runtimeSpecs: Array<[string, string, boolean?]> = [
    [t('ui.workbench.hostname'), d.hostname || '—', true],
    [t('ui.run.user'), d.user || '—', true],
    [t('ui.workbench.directory'), d.working_dir || '—', true],
    ['TTY', t(d.tty ? 'ui.common.enabled' : 'ui.common.disabled')],
    ['stdin', t(d.open_stdin ? 'ui.common.enabled' : 'ui.common.disabled')],
    [t('ui.run.cpuShares'), d.cpu_shares ? String(d.cpu_shares) : '—', true],
    [t('ui.run.cpuQuota'), d.cpu_quota_cores ? String(d.cpu_quota_cores) : '—', true],
    [t('ui.run.memoryLimit'), d.memory_mb ? formatBytes(d.memory_mb * 1024 * 1024) : '—', true],
    [t('ui.run.privileged'), t(d.privileged ? 'ui.common.enabled' : 'ui.common.disabled')],
    [t('ui.workbench.platform'), d.platform || '—', true],
    [t('ui.common.created'), formatTimestamp(d.created_at), true],
    [t('ui.workbench.started'), formatTimestamp(d.started_at), true],
  ]
  if (d.finished_at && !d.finished_at.startsWith('0001-'))
    runtimeSpecs.push([t('ui.workbench.finished'), formatTimestamp(d.finished_at), true])

  return (
    <div className="@container px-4 text-sm">
      <DialogPresence>
        {forwardPort && (
          <ForwardDialog
            initial={{ environment_id: environment.id, container_id: d.id, container_port: forwardPort }}
            onClose={() => setForwardPort(undefined)}
          />
        )}
      </DialogPresence>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b py-3 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <ImageIcon className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="sr-only">{t('ui.containers.colImage')}</span>
          <span title={d.image_id} className="font-mono text-[13px] wrap-anywhere select-text">
            {d.image || d.image_id || '—'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <span className="mr-1 text-muted-foreground">ID</span>
          <span className="font-mono select-all" title={d.id}>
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
        </div>
        {d.stack && (
          <dl className="flex min-w-0 items-center gap-2">
            <dt className="shrink-0 text-muted-foreground">{t('ui.nav.stacks')}</dt>
            <dd className="min-w-0 truncate">
              <button
                type="button"
                className="max-w-full truncate font-medium text-foreground transition-colors hover:text-primary hover:underline"
                title={d.stack}
                onClick={() =>
                  navigate(
                    stackId
                      ? linkedDetailPath(environment.id, 'stacks', stackId, location, params)
                      : environmentPath(environment.id, 'stacks')
                  )
                }
              >
                {d.stack}
              </button>
            </dd>
          </dl>
        )}
        {d.health_status && (
          <span className="ml-auto flex items-center gap-2">
            <span className="text-muted-foreground">{t('ui.workbench.health')}</span>
            <span className={healthTone}>{d.health_status}</span>
          </span>
        )}
      </div>
      <div className="grid gap-y-4 py-4 @3xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] @3xl:gap-x-5">
        <div className="min-w-0 divide-y">
          <Section icon={Terminal} title={t('ui.workbench.runtime')}>
            <dl className="grid grid-cols-[fit-content(46%)_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 text-xs leading-5">
              <dt className="text-muted-foreground">{t('ui.run.restartTitle')}</dt>
              <dd className="flex flex-wrap gap-x-3">
                <span className="font-mono select-text">{d.restart_policy || '—'}</span>
                <span className="text-muted-foreground">
                  {t('ui.workbench.restarts')} {d.restart_count}
                </span>
              </dd>
              {runtimeSpecs.map(([label, value, mono]) => (
                <div className="contents" key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className={cn('wrap-anywhere select-text', mono && 'font-mono tabular-nums')}>{value}</dd>
                </div>
              ))}
            </dl>
            <dl className="mt-3 space-y-2 border-t pt-3 text-xs">
              {[
                [t('ui.run.entrypointTitle'), formatArgs(d.entrypoint)],
                [t('ui.run.cmdTitle'), formatArgs(d.command)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="mt-1 max-h-30 overflow-y-auto font-mono leading-5 wrap-anywhere select-text">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        </div>
        <div className="min-w-0 divide-y @3xl:border-l @3xl:pl-5">
          <Section icon={ArrowLeftRight} title={t('ui.containers.colPorts')} count={d.ports.length}>
            <ul className="space-y-1.5 font-mono text-xs tabular-nums select-text">
              {d.ports.map((port, index) => (
                <li className="flex flex-wrap items-center gap-x-2 gap-y-1 leading-6" key={index}>
                  {!!port.host_port && (
                    <>
                      <span className="wrap-anywhere">
                        {port.host_ip?.includes(':') ? '[' + port.host_ip + ']' : port.host_ip || '*'}:{port.host_port}
                      </span>
                      <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                    </>
                  )}
                  <span>{port.container_port}</span>
                  <span className="rounded bg-muted px-1.5 text-[11px] leading-5 text-muted-foreground uppercase">
                    {port.protocol}
                  </span>
                  {environment.connection.kind === 'ssh' && d.state === 'running' && port.protocol === 'tcp' && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="ml-auto font-sans"
                      onClick={() => setForwardPort(port.container_port)}
                    >
                      <ArrowLeftRight />
                      {t('ui.workbench.forward')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Section>
          <Section icon={NetworkIcon} title={t('ui.networks.title')} count={d.networks.length}>
            <ul className="space-y-2 text-xs leading-5 select-text">
              {d.networks.map((n) => (
                <li key={n.name} className="flex flex-wrap justify-between gap-x-4 wrap-anywhere">
                  <button
                    type="button"
                    className="cursor-pointer text-left font-medium hover:underline"
                    onClick={() => openResource('networks', n.name)}
                  >
                    {n.name}
                  </button>
                  <span className="font-mono">
                    {[n.ipv4_address, n.ipv6_address].filter(Boolean).join(' / ')}
                    {n.gateway && <span className="text-muted-foreground"> → {n.gateway}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
          <Section icon={HardDrive} title={t('ui.workbench.mounts')} count={d.mounts.length}>
            <ul className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 gap-y-2 font-mono text-xs leading-5 select-text">
              {d.mounts.map((mount, index) => (
                <li key={index} className="col-span-full grid grid-cols-subgrid items-start">
                  <span className="text-muted-foreground">{mount.kind}</span>
                  <span className="wrap-anywhere">
                    {mount.kind === 'volume' && mount.name ? (
                      <button
                        type="button"
                        className="cursor-pointer text-left hover:underline"
                        onClick={() => openResource('volumes', mount.name)}
                      >
                        {mount.name}
                      </button>
                    ) : (
                      <span className="text-muted-foreground">{mount.name || mount.source || '—'}</span>
                    )}{' '}
                    → {mount.destination}
                  </span>
                  <span className="rounded bg-muted px-1.5 text-[11px] text-muted-foreground">
                    {mount.read_only ? 'RO' : 'RW'}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
          <MetadataSection kind="env" entries={d.env.map(splitEntry)} />
          <MetadataSection kind="labels" entries={Object.entries(d.labels).map(([key, value]) => ({ key, value }))} />
        </div>
      </div>
    </div>
  )
}
