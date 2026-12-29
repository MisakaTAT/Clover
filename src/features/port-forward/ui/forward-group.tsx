import { readingProps } from '@/shared/lib/reading-props'
import type { ForwardReading } from '@/features/port-forward/api/use-port-forwards'
import { endpoint } from '@/shared/lib/endpoint'
import { copyText } from '@/shared/lib/clipboard'
import { Expandable } from '@/shared/components/expandable'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ChevronRight,
  Copy,
  CopyPlus,
  Ellipsis,
  ExternalLink,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  RotateCw,
  Square,
  Trash2,
} from 'lucide-react'
import type { ForwardAction, PortForward } from '@/types/app-bindings'
import { surfaceCard } from '@/shared/styles/variants'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/shared/ui/dropdown-menu'
import { OutputDetails } from '@/shared/components/output-details'
import { cn } from '@/shared/lib/utils'
import { formatAppError, resolveAppError, openExternalUrl } from '@/shared/lib/errors'
import { formatBytes, MISSING_VALUE } from '@/shared/lib/format'
import { formatNowTime } from '@/shared/lib/datetime'
import {
  duplicateDraft,
  type ForwardDraft,
  actionLabels,
  localAddress,
  matchesStatus,
  statusLabels,
  webUrl,
  type groupForwards,
} from '@/features/port-forward/model/forward-state'
import { ForwardPath } from '@/features/port-forward/ui/forward-path'
import { Rates } from '@/features/port-forward/ui/forward-traffic'

const icons = { start: Play, stop: Square, restart: RotateCw, delete: Trash2 }
const colors = {
  listening: 'bg-emerald-500',
  stopped: 'bg-muted-foreground/60',
  starting: 'bg-sky-500 animate-pulse',
  reconnecting: 'bg-amber-500 animate-pulse',
  failed: 'bg-destructive',
}

interface Actions {
  busy: boolean
  run: (action: ForwardAction, rules: PortForward[]) => void
}
interface Controls extends Actions {
  edit: (draft: ForwardDraft) => void
  selected: Set<string>
  toggle: (rules: PortForward[], checked: boolean) => void
}

export function BulkActions({ rules, busy, run, menu = false }: Actions & { rules: PortForward[]; menu?: boolean }) {
  const { t } = useTranslation()
  return (Object.keys(icons) as ForwardAction[]).map((action) => {
    const Icon = icons[action]
    const disabled =
      busy ||
      !rules.some(
        (r) =>
          action === 'delete' ||
          (action === 'stop'
            ? r.bound_port || r.status === 'starting'
            : r.status !== 'starting' && (action === 'start' ? !r.bound_port : !!r.bound_port))
      )
    const label = t(actionLabels[action])
    return menu ? (
      <DropdownMenuItem
        key={action}
        disabled={disabled}
        variant={action === 'delete' ? 'destructive' : 'default'}
        onClick={() => run(action, rules)}
      >
        <Icon />
        {label}
      </DropdownMenuItem>
    ) : (
      <Button
        key={action}
        variant="ghost"
        size="sm"
        disabled={disabled}
        aria-label={label}
        title={label}
        className={action === 'delete' ? 'text-destructive' : ''}
        onClick={() => run(action, rules)}
      >
        <Icon />
        <span className="hidden @xl:inline">{label}</span>
      </Button>
    )
  })
}

function More({ label, disabled }: { label: string; disabled: boolean }) {
  return (
    <DropdownMenuTrigger
      disabled={disabled}
      render={<Button variant="ghost" size="icon-sm" title={label} aria-label={label} />}
    >
      <Ellipsis />
    </DropdownMenuTrigger>
  )
}

export function ForwardGroup({
  group,
  speeds,
  controls,
}: {
  group: ReturnType<typeof groupForwards>[number]
  speeds: Map<string, ForwardReading>
  controls: Controls
}) {
  const { t } = useTranslation()
  const { environment: env, rules, id } = group
  const { selected, toggle, busy, run } = controls
  const [collapsed, setCollapsed] = useState(false)
  const count = rules.filter((r) => selected.has(r.id)).length
  return (
    <section className={`overflow-hidden ${surfaceCard}`}>
      <div className="flex h-11 items-center gap-3 bg-muted/40 px-3">
        <Checkbox
          aria-label={t('ui.portForward.selectGroup', { name: env?.name ?? id })}
          disabled={busy || collapsed}
          checked={count === rules.length}
          indeterminate={count > 0 && count < rules.length}
          onCheckedChange={(checked) => toggle(rules, checked)}
        />
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium"
          aria-expanded={!collapsed}
          onClick={() => {
            if (!collapsed) toggle(rules, false)
            setCollapsed(!collapsed)
          }}
        >
          <ChevronRight
            className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', !collapsed && 'rotate-90')}
          />
          <span className="truncate">{env?.name ?? id}</span>
        </button>
        <DropdownMenu>
          <More label={t('ui.portForward.groupActions')} disabled={busy || collapsed} />
          <DropdownMenuContent align="end" className="w-44">
            <BulkActions rules={rules} menu busy={busy} run={run} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Expandable open={!collapsed}>
        {rules.map((rule) => (
          <ForwardRow key={rule.id} rule={rule} speed={speeds.get(rule.id)} controls={controls} />
        ))}
      </Expandable>
    </section>
  )
}

function ForwardRow({ rule: r, speed, controls }: { rule: PortForward; speed?: ForwardReading; controls: Controls }) {
  const { t } = useTranslation()
  const { busy, run, edit, toggle, selected } = controls
  const [open, setOpen] = useState(false)
  const address = localAddress(r)
  const url = webUrl(r)
  const openInBrowser = url ? () => void openExternalUrl(url) : undefined
  const custom = r.target_kind === 'custom'
  const name = custom ? (r.remote_host ?? '') : r.container_name || r.container_id.slice(0, 12)
  const port = r.bound_port ?? r.local_port
  const autoLabel = t('ui.portForward.auto')
  const localTitle = port ? endpoint(r.bind_address, port) : autoLabel
  const local = port ? localTitle : <span className="font-sans text-muted-foreground">{autoLabel}</span>
  const method = custom
    ? t('ui.portForward.custom')
    : r.target?.published
      ? t('ui.portForward.published')
      : r.target?.host === '127.0.0.1'
        ? t('ui.portForward.hostNetwork')
        : t('ui.portForward.containerIp')
  const active = !!r.bound_port
  const starting = r.status === 'starting'
  const retry = matchesStatus(r, 'issues')
  const primary = retry && active ? 'restart' : active || starting ? 'stop' : 'start'
  const Icon = retry ? RotateCcw : icons[primary]
  const action = t(retry ? 'ui.common.retry' : actionLabels[primary])
  const error = r.last_error
  const rates = <Rates reading={speed} />
  const checked = selected.has(r.id)
  const copy = () => address && copyText(address, t('ui.portForward.copied', { address }))
  return (
    <div
      className={cn('border-t px-3 py-2 hover:bg-muted/20 motion-safe:transition-colors', checked && 'bg-primary/5')}
    >
      <div className="flex min-h-8 items-center gap-3">
        <Checkbox
          checked={checked}
          disabled={busy}
          aria-label={t('ui.portForward.selectRule', { name, port: r.container_port })}
          onCheckedChange={(v) => toggle([r], v)}
        />
        <div className="relative grid min-w-0 flex-1 items-center gap-x-3 gap-y-1 @xl:grid-cols-[minmax(0,1fr)_8rem] @4xl:grid-cols-[minmax(0,1fr)_9rem]">
          <div className="min-w-0 space-y-1">
            <span className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                className="shrink-0 cursor-pointer after:absolute after:inset-0"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                <ChevronRight
                  className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-90')}
                />
                <span className="sr-only">
                  {name}:{r.container_port}
                </span>
              </button>
              <ForwardPath
                local={local}
                localTitle={localTitle}
                name={name}
                port={r.container_port}
                onOpen={openInBrowser}
              />
            </span>
            {active && (
              <div
                {...readingProps(speed?.staleAt)}
                className="flex flex-wrap gap-x-4 gap-y-1 pl-5.5 text-xs text-muted-foreground tabular-nums"
              >
                <span>
                  {t('ui.portForward.activeConnections')} {speed?.active_connections ?? MISSING_VALUE}
                </span>
                <span>
                  {t('ui.portForward.txTotal')} {speed ? formatBytes(speed.tx_total_bytes) : MISSING_VALUE}
                </span>
                <span>
                  {t('ui.portForward.rxTotal')} {speed ? formatBytes(speed.rx_total_bytes) : MISSING_VALUE}
                </span>
              </div>
            )}
          </div>
          <span className="flex items-center gap-1.5 pl-5.5 text-xs whitespace-nowrap @xl:pl-0">
            {starting ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <span className={cn('size-1.5 rounded-full', colors[r.status])} />
            )}
            {t(statusLabels[r.status])}
          </span>
        </div>
        <div className="hidden w-46 shrink-0 justify-end text-muted-foreground @4xl:flex">
          {active ? rates : MISSING_VALUE}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={busy}
            aria-label={action}
            title={action}
            onClick={() => run(primary, [r])}
          >
            <Icon className={cn(!active && !retry && 'text-emerald-600 dark:text-emerald-400')} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={!address}
            aria-label={t('ui.portForward.copyAddress')}
            title={t('ui.portForward.copyAddress')}
            onClick={() => void copy()}
          >
            <Copy />
          </Button>
          <DropdownMenu>
            <More label={t('ui.common.moreActions')} disabled={busy} />
            <DropdownMenuContent className="w-48" align="end">
              <DropdownMenuItem disabled={starting} onClick={() => edit(r)}>
                <Pencil />
                {t('ui.common.edit')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => edit(duplicateDraft(r))}>
                <CopyPlus />
                {t('ui.portForward.clone')}
              </DropdownMenuItem>
              {active && !starting && (
                <DropdownMenuItem onClick={() => run(retry ? 'stop' : 'restart', [r])}>
                  {retry ? <Square /> : <RotateCw />}
                  {t(retry ? 'ui.portForward.stop' : 'ui.portForward.restart')}
                </DropdownMenuItem>
              )}
              {openInBrowser && (
                <DropdownMenuItem onClick={openInBrowser}>
                  <ExternalLink />
                  {t('ui.portForward.openWeb')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => run('delete', [r])}>
                <Trash2 />
                {t('ui.common.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {error && (
        <OutputDetails
          label={t('ui.portForward.failureInfo')}
          output={formatAppError(resolveAppError(error.error))}
          time={formatNowTime(error.at_ms)}
          failed
          action={
            <Button size="xs" variant="link" disabled={busy || starting} onClick={() => edit(r)}>
              {t('ui.portForward.fix')}
            </Button>
          }
        />
      )}
      <Expandable open={open}>
        <div className="mt-2 ml-7 space-y-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground select-text">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl:grid-cols-3 [&_dd]:mt-1 [&_dd]:break-all [&_dd]:text-foreground">
            <div>
              <dt>{t('ui.portForward.local')}</dt>
              <dd className="font-mono">
                {port ? (
                  endpoint(r.bind_address, port)
                ) : (
                  <>
                    {endpoint(r.bind_address, '')}
                    <span className="font-sans">{t('ui.portForward.auto')}</span>
                  </>
                )}
                {active && !r.local_port && (
                  <span className="ml-1.5 font-sans text-muted-foreground">({t('ui.portForward.auto')})</span>
                )}
              </dd>
            </div>
            <div>
              <dt>{t('ui.portForward.method')}</dt>
              <dd>{custom || r.target ? method : MISSING_VALUE}</dd>
            </div>
            <div>
              <dt>{t('ui.portForward.remoteAddress')}</dt>
              <dd className="font-mono">
                {custom
                  ? endpoint(name, r.container_port)
                  : r.target
                    ? endpoint(r.target.host, r.target.port)
                    : MISSING_VALUE}
              </dd>
            </div>
            <div>
              <dt>{t(custom ? 'ui.portForward.remoteHost' : 'ui.portForward.targetContainer')}</dt>
              <dd className={custom ? 'font-mono' : undefined}>{name}</dd>
            </div>
            <div>
              <dt>{t(custom ? 'ui.portForward.remotePort' : 'ui.portForward.containerPort')}</dt>
              <dd className="font-mono">{r.container_port}/tcp</dd>
            </div>
            <div>
              <dt>{t('ui.portForward.autoStart')}</dt>
              <dd>{t(r.auto_start ? 'ui.portForward.yes' : 'ui.portForward.no')}</dd>
            </div>
          </dl>
          {(!custom || active) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
              {!custom && (
                <span className="flex gap-2">
                  ID<code className="break-all text-foreground">{r.container_id}</code>
                </span>
              )}
              {active && rates}
            </div>
          )}
        </div>
      </Expandable>
    </div>
  )
}
