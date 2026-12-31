import { endpoint } from '@/shared/lib/endpoint'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { z } from '@/shared/lib/zod'
import { ArrowLeftRight, Loader2, TriangleAlert } from 'lucide-react'
import { useSshEnvironments } from '@/features/environments/api/use-environments'
import { useContainers } from '@/features/containers/api/use-containers'
import { FilterSelect, MonoInput, toast } from '@/shared/components'
import { FormFieldRow } from '@/shared/components/form-field'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/shared/components/tabs'
import { Switch } from '@/shared/ui/switch'
import { getErrorMessage, hasErrorCode } from '@/shared/lib/errors'
import { APP_PATHS } from '@/shared/lib/app-router'
import {
  useForwardTargets,
  useLocalAddresses,
  usePortForwards,
  useSaveForward,
} from '@/features/port-forward/api/use-port-forwards'
import { ForwardPath } from '@/features/port-forward/ui/forward-path'
import { conflicts, type ForwardDraft } from '@/features/port-forward/model/forward-state'

const ipv4 = z.ipv4()
const ipv6 = z.ipv6()
const hostname = z.hostname()

function normalizeHost(value: string) {
  const host = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  if (host.includes(':') || host !== value) return ipv6.safeParse(host).success ? host.toLowerCase() : null
  if (/^[0-9.]+$/.test(host) && host.replace(/[.]$/, '').includes('.'))
    return ipv4.safeParse(host).success ? host : null
  return hostname.safeParse(host).success ? host.toLowerCase() : null
}

function containerName(name: string) {
  return name.replace(/^[/]+/, '')
}

export function ForwardDialog({
  initial,
  onClose,
  onLocate,
}: {
  initial: ForwardDraft
  onClose: () => void
  onLocate?: (id: string) => void
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const localId = useId()
  const hostId = useId()
  const portId = useId()
  const optionsId = useId()
  const { data: environments = [] } = useSshEnvironments()
  const { data: rules = [] } = usePortForwards()
  const { data: addresses = [] } = useLocalAddresses()
  const [draft, setDraft] = useState(initial)
  const [local, setLocal] = useState(initial.local_port ? String(initial.local_port) : '')
  const save = useSaveForward()
  const env = draft.environment_id || (environments.length === 1 ? environments[0].id : '')
  const custom = draft.target_kind === 'custom'
  const host = draft.remote_host ?? ''
  const normalizedHost = custom && host ? normalizeHost(host) : null
  const invalidHost = custom && !!host && !normalizedHost
  const containers = useContainers(env, !custom)
  const running = containers.data?.filter((c) => c.state === 'running') ?? []
  const existing = rules.find((r) => r.id === initial.id)
  const byName =
    existing?.target_kind === 'container' &&
    existing.container_id === draft.container_id &&
    existing.environment_id === env
      ? running.filter((c) => containerName(c.name) === containerName(existing.container_name))
      : []
  const container = custom
    ? undefined
    : (running.find((c) => draft.container_id?.startsWith(c.id)) ?? (byName.length === 1 ? byName[0] : undefined))
  const targets = useForwardTargets(env, container?.id ?? '')
  const data = targets.data
  const ports = data?.targets ?? []
  const [containerPort, setContainerPort] = useState(custom ? undefined : initial.container_port?.toString())
  const [customPort, setCustomPort] = useState(custom ? String(initial.container_port ?? '') : '')
  const portText = custom ? customPort : (containerPort ?? (ports.length === 1 ? String(ports[0].container_port) : ''))
  const port = Number(portText)
  const invalidRemote = portText !== '' && (!/^\d+$/.test(portText) || port < 1 || port > 65535)
  const targetName = custom ? normalizedHost : container?.name || container?.id
  const bind = draft.bind_address ?? '127.0.0.1'
  const localPort = Number(local)
  const invalid = local !== '' && (!/^\d+$/.test(local) || localPort < 1 || localPort > 65535)
  const conflict = conflicts(rules, initial.id, bind, localPort)
  const unavailable = hasErrorCode(
    save.error,
    'port_forward.local_port_unavailable',
    'port_forward.local_port_conflict'
  )
  const restart = !!existing?.bound_port
  const duplicate = rules.find((r) => {
    if (r.id === initial.id || r.environment_id !== env || r.container_port !== port) return false
    if (custom)
      return r.target_kind === 'custom' && !!normalizedHost && normalizeHost(r.remote_host ?? '') === normalizedHost
    if (r.target_kind !== 'container' || !data) return false
    const name = containerName(data.container_name)
    return r.container_id === data.container_id || (!!name && containerName(r.container_name) === name)
  })
  const busy = save.isPending
  const error = custom ? null : (containers.error ?? targets.error)
  const missing = !custom && !!draft.container_id && !container && !containers.isFetching
  const stopped = missing && containers.data?.some((c) => draft.container_id?.startsWith(c.id))
  const canSave =
    !!env &&
    !!port &&
    !invalidRemote &&
    (custom ? !!normalizedHost : !!container && !!data && !error && !targets.isFetching) &&
    !invalid &&
    !conflict &&
    !busy &&
    (!initial.id || !!existing)
  const update = (next: ForwardDraft) => {
    save.reset()
    setDraft({ ...draft, ...next })
  }
  const submit = (start: boolean) => {
    if (!canSave) return
    save.mutate(
      [
        initial.id ?? null,
        {
          environment_id: env,
          target_kind: custom ? 'custom' : 'container',
          remote_host: normalizedHost,
          container_id: custom ? '' : (data?.container_id ?? ''),
          container_port: port,
          bind_address: bind,
          local_port: localPort,
          auto_start: draft.auto_start ?? false,
        },
        start,
      ],
      {
        onSuccess: (rule) => {
          toast.success(
            rule.bound_port
              ? t('ui.portForward.bound', { address: endpoint(rule.bind_address, rule.bound_port) })
              : t('ui.portForward.saved')
          )
          onClose()
        },
      }
    )
  }
  const selector = 'w-full min-w-0 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate'
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t(initial.id ? 'ui.portForward.editTitle' : 'ui.portForward.createTitle')}
      icon={ArrowLeftRight}
      disableClose={busy}
      widthClassName="w-[min(620px,94vw)] min-w-0"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('ui.common.cancel')}
          </Button>
          {!restart && (
            <Button variant="outline" disabled={!canSave} onClick={() => submit(false)}>
              {t('ui.portForward.saveOnly')}
            </Button>
          )}
          <Button disabled={!canSave} onClick={() => submit(true)}>
            {busy && <Loader2 className="animate-spin" />}
            {t(restart ? 'ui.portForward.saveRestart' : 'ui.portForward.saveStart')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <fieldset className="min-w-0 space-y-3" disabled={busy}>
          <legend className="text-xs font-medium text-muted-foreground">{t('ui.portForward.remote')}</legend>
          <FormFieldRow label={t('ui.portForward.environment')}>
            <FilterSelect
              size="default"
              className={selector}
              label={t('ui.portForward.environment')}
              value={env}
              placeholder={t('ui.portForward.selectEnv')}
              options={environments.map((e) => ({ value: e.id, label: e.name + ' · ' + e.host }))}
              disabled={busy}
              onValueChange={(environment_id) => {
                setContainerPort(undefined)
                update({ environment_id, container_id: undefined })
              }}
            />
          </FormFieldRow>
          <Tabs
            value={custom ? 'custom' : 'container'}
            onValueChange={(kind) => {
              update({ target_kind: kind === 'custom' ? 'custom' : 'container' })
            }}
          >
            <TabsList aria-label={t('ui.portForward.remote')} className="w-full">
              <TabsTrigger value="container" disabled={busy}>
                {t('ui.portForward.containerPort')}
              </TabsTrigger>
              <TabsTrigger value="custom" disabled={busy}>
                {t('ui.portForward.custom')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-3">
            {custom ? (
              <FormFieldRow label={t('ui.portForward.remoteHost')} htmlFor={hostId}>
                <MonoInput
                  id={hostId}
                  placeholder="127.0.0.1"
                  value={host}
                  aria-invalid={invalidHost}
                  onChange={(e) => update({ remote_host: e.target.value })}
                />
              </FormFieldRow>
            ) : (
              <FormFieldRow label={t('ui.portForward.colContainer')}>
                <FilterSelect
                  size="default"
                  className={selector}
                  value={container?.id ?? ''}
                  label={t('ui.portForward.colContainer')}
                  disabled={!running.length || busy}
                  options={running.map((c) => ({ value: c.id, label: c.name }))}
                  loading={containers.isFetching && !running.length}
                  placeholder={t('ui.portForward.selectContainer')}
                  onValueChange={(container_id) => {
                    setContainerPort(undefined)
                    update({ container_id })
                  }}
                />
              </FormFieldRow>
            )}
            <FormFieldRow
              label={t(custom ? 'ui.portForward.remotePort' : 'ui.portForward.containerPort')}
              htmlFor={portId}
            >
              <MonoInput
                id={portId}
                inputMode="numeric"
                list={custom || !ports.length ? undefined : optionsId}
                placeholder="1-65535"
                className="tabular-nums"
                value={portText}
                aria-invalid={invalidRemote}
                onChange={(e) => {
                  save.reset()
                  if (custom) setCustomPort(e.target.value)
                  else setContainerPort(e.target.value)
                }}
              />
              {!custom && (
                <datalist id={optionsId}>
                  {ports.map((p) => (
                    <option key={p.container_port} value={p.container_port}>
                      {p.container_port}/tcp
                    </option>
                  ))}
                </datalist>
              )}
            </FormFieldRow>
          </div>
          {(invalidHost || invalidRemote) && (
            <p role="alert" className="text-xs text-destructive">
              {t(
                invalidHost ? 'backend.errors.port_forward.remote_host_invalid.message' : 'ui.portForward.invalidPort'
              )}
            </p>
          )}
          {!custom && (error || missing || (env && !containers.isFetching && !running.length)) ? (
            <div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">
              {error
                ? getErrorMessage(error)
                : stopped
                  ? t('backend.errors.port_forward.container_stopped.message')
                  : missing
                    ? t('backend.errors.port_forward.container_changed.message')
                    : t('ui.portForward.noContainers')}
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  void containers.refetch()
                  if (container) void targets.refetch()
                }}
              >
                {t('ui.common.retry')}
              </Button>
            </div>
          ) : null}
          {duplicate && (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              {t('ui.portForward.duplicate')}
              <Button
                variant="link"
                size="xs"
                onClick={() => {
                  onClose()
                  if (onLocate) onLocate(duplicate.id)
                  else navigate(APP_PATHS.portForward + '?q=' + encodeURIComponent(duplicate.id))
                }}
              >
                {t('ui.portForward.locate')}
              </Button>
            </div>
          )}
        </fieldset>
        <fieldset className="min-w-0 space-y-3 border-t pt-3" disabled={busy}>
          <div className="text-xs font-medium text-muted-foreground">{t('ui.portForward.local')}</div>
          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-3">
            <FormFieldRow label={t('ui.portForward.bindAddress')}>
              <FilterSelect
                size="default"
                className={selector}
                value={bind}
                label={t('ui.portForward.bindAddress')}
                disabled={busy}
                options={addresses.map((a) => ({ value: a.ip, label: a.name }))}
                placeholder={bind}
                onValueChange={(bind_address) => update({ bind_address })}
              />
            </FormFieldRow>
            <FormFieldRow label={t('ui.portForward.colLocalPort')} htmlFor={localId}>
              <MonoInput
                id={localId}
                inputMode="numeric"
                className="tabular-nums"
                value={local}
                placeholder={t('ui.portForward.auto')}
                aria-invalid={invalid || conflict || unavailable}
                onChange={(e) => {
                  save.reset()
                  setLocal(e.target.value)
                }}
              />
            </FormFieldRow>
          </div>
          {(invalid || conflict || unavailable) && (
            <div role="alert" className="flex items-center justify-between gap-2 text-xs text-destructive">
              {invalid
                ? t('ui.portForward.invalidPort')
                : conflict
                  ? t('backend.errors.port_forward.local_port_conflict.message', { port: local })
                  : getErrorMessage(save.error)}
              {local && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    save.reset()
                    setLocal('')
                  }}
                >
                  {t('ui.portForward.useAuto')}
                </Button>
              )}
            </div>
          )}
          {!bind.startsWith('127.') && bind !== '::1' && (
            <p className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
              <TriangleAlert className="size-4 shrink-0" />
              {t('ui.portForward.expose')}
            </p>
          )}
          <label className="flex items-center justify-between gap-3 text-sm">
            {t('ui.portForward.autoStart')}
            <Switch
              disabled={busy}
              checked={draft.auto_start ?? false}
              onCheckedChange={(auto_start) => update({ auto_start })}
            />
          </label>
        </fieldset>
        {targetName && !invalidHost && !invalidRemote && port > 0 && (
          <div className="rounded-lg bg-muted/60 px-3 py-2 select-text">
            <ForwardPath
              local={
                local ? (
                  endpoint(bind, local)
                ) : (
                  <>
                    {endpoint(bind, '')}
                    <span className="font-sans">{t('ui.portForward.auto')}</span>
                  </>
                )
              }
              localTitle={endpoint(bind, local || t('ui.portForward.auto'))}
              name={targetName}
              port={port}
            />
          </div>
        )}
        {restart && <p className="text-xs text-muted-foreground">{t('ui.portForward.restartHint')}</p>}
      </div>
    </StandardDialog>
  )
}
