import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useIsMutating } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { UnsavedChanges } from '@/shared/components/app-router'
import {
  daemonSettingsToFormValues,
  dockerDaemonDefaultValues,
  dockerDaemonFormSchema,
  formValuesToDaemonUpdate,
  type DockerDaemonFormValues,
} from '@/features/engine/model/daemon-schema'
import {
  DockerRecoveryError,
  useDaemonState,
  useDockerDaemonSettings,
  useRestartDockerDaemon,
  useUpdateDockerDaemonSettings,
} from '@/features/engine/api/use-docker-access'
import { DaemonChanges } from '@/features/engine/ui/daemon-changes'
import DockerSudoPasswordDialog from '@/features/engine/ui/docker-sudo-password-dialog'
import { Loader2, RefreshCw, RotateCw, Save, Undo2 } from 'lucide-react'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Switch } from '@/shared/ui/switch'
import { Input } from '@/shared/ui/input'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { Textarea } from '@/shared/ui/textarea'
import { getErrorMessage, isPermissionRelatedError, toastAppError } from '@/shared/lib/errors'
import { ConfirmDialog, LoadingState, PageShell, PageToolbar, PageContent } from '@/shared/components'
import { toast } from '@/shared/components/toast'

interface Props {
  envId: string
}

export default function DockerManagePanel({ envId }: Props) {
  const { t } = useTranslation()
  const daemonFormId = useId()
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [authorize, setAuthorize] = useState<((password: string) => Promise<void>) | null>(null)
  const daemonSettingsQuery = useDockerDaemonSettings(envId)
  const updateDaemonSettings = useUpdateDockerDaemonSettings(envId)
  const restartDaemon = useRestartDockerDaemon(envId)

  const daemonForm = useForm<DockerDaemonFormValues>({
    resolver: zodResolver(dockerDaemonFormSchema),
    defaultValues: dockerDaemonDefaultValues(),
    mode: 'onSubmit',
  })

  const { data, error, refetch } = daemonSettingsQuery
  const dirty = daemonForm.formState.isDirty
  const saving = useIsMutating({ mutationKey: [...qk.dockerDaemon(envId), 'save'] }) > 0
  const restarting = useIsMutating({ mutationKey: [...qk.dockerDaemon(envId), 'restart'] }) > 0
  const state = useDaemonState(envId)
  const recovering = state === 'recovering'
  const busy = saving || restarting
  const {
    register,
    control,
    formState: { errors },
  } = daemonForm

  useEffect(() => {
    if (data && !dirty) daemonForm.reset(daemonSettingsToFormValues(data))
  }, [daemonForm, data, dirty])

  async function persistUpdate(values: DockerDaemonFormValues, leave?: () => void, password?: string) {
    if (!data || busy || !dirty) return
    try {
      await updateDaemonSettings.mutateAsync(formValuesToDaemonUpdate(values, password ?? null))
      daemonForm.reset(values)
      toast.success(t('ui.daemon.saved'))
      setAuthorize(null)
      leave?.()
    } catch (e) {
      if (!password && isPermissionRelatedError(e)) {
        setAuthorize(() => (password: string) => persistUpdate(values, leave, password))
        return
      }
      toastAppError(e)
    }
  }

  async function runRestart(password?: string) {
    if (busy || dirty || !data) return
    try {
      await restartDaemon.mutateAsync({ password: password ?? null })
      setAuthorize(null)
      toast.success(t('ui.daemon.restarted'))
    } catch (e) {
      if (e instanceof DockerRecoveryError) {
        setAuthorize(null)
        toast.error(t('ui.daemon.restartPending'), { description: t('ui.daemon.restartPendingAction') })
      } else if (!password && isPermissionRelatedError(e)) {
        setAuthorize(() => runRestart)
      } else {
        toastAppError(e)
      }
    }
  }

  async function recheck() {
    try {
      await restartDaemon.mutateAsync({ checkOnly: true })
      toast.success(t('ui.dockerAccess.ok'))
    } catch (e) {
      toastAppError(e)
    }
  }

  const submit = (leave?: () => void) => createToastFormSubmit(daemonForm, (values) => persistUpdate(values, leave))

  if (!data)
    return (
      <PageShell>
        {error ? (
          <div role="alert" className="m-auto flex flex-col items-center gap-3 px-4 text-sm">
            <p className="text-destructive">{getErrorMessage(error)}</p>
            <Button
              variant="outline"
              size="sm"
              disabled={daemonSettingsQuery.isFetching}
              onClick={() => void refetch()}
            >
              {t('ui.common.retry')}
            </Button>
          </div>
        ) : (
          <LoadingState />
        )}
      </PageShell>
    )

  return (
    <PageShell>
      {dirty && <UnsavedChanges busy={busy} onSave={(leave) => void submit(leave)()} />}
      <PageToolbar
        left={
          <Button
            type="button"
            variant="outline"
            onClick={() => (recovering ? void recheck() : setConfirmRestart(true))}
            disabled={busy || dirty}
            title={dirty ? t('ui.daemon.saveFirst') : undefined}
          >
            {restarting ? <Loader2 className="animate-spin" /> : recovering ? <RefreshCw /> : <RotateCw />}
            {recovering ? t('ui.daemon.recheck') : t(restarting ? 'ui.daemon.restarting' : 'ui.daemon.restart')}
          </Button>
        }
        right={
          <div className="flex min-w-0 items-center gap-3">
            {!restarting && !saving && (
              <span
                role="status"
                className={
                  state === 'pending' ? 'text-xs text-amber-600 dark:text-amber-400' : 'text-xs text-muted-foreground'
                }
              >
                {dirty
                  ? t('ui.daemon.unsaved')
                  : state === 'pending'
                    ? t('ui.daemon.pending')
                    : recovering
                      ? t('ui.daemon.offline')
                      : t('ui.daemon.fileSaved')}
              </span>
            )}
            <ButtonGroup aria-label={t('ui.common.actions')}>
              <Button
                type="button"
                variant="outline"
                title={t('ui.daemon.revert')}
                onClick={() => daemonForm.reset(daemonSettingsToFormValues(data))}
                disabled={busy || !dirty}
              >
                <Undo2 />
                {t('ui.daemon.revert')}
              </Button>
              <Button type="submit" variant="outline" form={daemonFormId} disabled={busy || !dirty}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                {t('ui.common.save')}
              </Button>
            </ButtonGroup>
          </div>
        }
      />
      <PageContent>
        {recovering && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {t('ui.daemon.restartPending')}
          </p>
        )}
        {dirty && <DaemonChanges current={data} control={control} />}
        <form
          id={daemonFormId}
          onSubmit={submit()}
          className="@container divide-y divide-border rounded-xl border border-border bg-card"
        >
          <DaemonRow
            label={t('ui.daemon.mirrors')}
            hint={t('ui.daemon.mirrorsHint')}
            htmlFor={daemonFormId + '-mirrors'}
          >
            <Textarea
              {...register('mirrorText')}
              id={daemonFormId + '-mirrors'}
              spellCheck={false}
              placeholder="https://mirror.example.com"
              className="h-24 resize-none font-mono text-xs"
              disabled={busy}
              aria-invalid={!!errors.mirrorText}
            />
          </DaemonRow>
          <DaemonRow
            label={t('ui.daemon.socketPath')}
            hint={t('ui.daemon.socketHint')}
            htmlFor={daemonFormId + '-socket'}
          >
            <Input
              {...register('socket_path')}
              id={daemonFormId + '-socket'}
              spellCheck={false}
              placeholder="unix:///var/run/docker.sock"
              className="font-mono text-xs"
              disabled={busy}
              aria-invalid={!!errors.socket_path}
            />
          </DaemonRow>
          <DaemonRow
            label="cgroup driver"
            hint={t('ui.daemon.cgroupCurrent', { driver: data.cgroup_driver || t('ui.common.default') })}
          >
            <Controller
              control={control}
              name="cgroup_driver"
              render={({ field }) => (
                <RadioGroup
                  value={field.value || 'default'}
                  aria-label="cgroup driver"
                  onValueChange={(value) => field.onChange(value === 'default' ? '' : value)}
                  disabled={busy}
                  className="flex flex-wrap items-center gap-x-5 gap-y-2 @xl:justify-end"
                >
                  {['default', 'systemd', 'cgroupfs'].map((driver) => (
                    <label key={driver} className="flex cursor-pointer items-center gap-2 text-sm">
                      <RadioGroupItem value={driver} />
                      {driver === 'default' ? t('ui.common.default') : driver}
                    </label>
                  ))}
                </RadioGroup>
              )}
            />
          </DaemonRow>
          <DaemonRow label="Live restore" hint={t('ui.daemon.liveRestoreHint')} htmlFor={daemonFormId + '-live'} toggle>
            <Controller
              control={control}
              name="live_restore"
              render={({ field }) => (
                <Switch
                  id={daemonFormId + '-live'}
                  aria-label="Live restore"
                  checked={field.value}
                  disabled={busy}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </DaemonRow>
          <Controller
            control={control}
            name="log_rotation"
            render={({ field }) => (
              <div>
                <DaemonRow
                  label={t('ui.daemon.logRotation')}
                  hint={t('ui.daemon.rotationHint')}
                  htmlFor={daemonFormId + '-rotation'}
                  toggle
                >
                  <Switch
                    id={daemonFormId + '-rotation'}
                    aria-label={t('ui.daemon.logRotation')}
                    checked={field.value}
                    disabled={busy}
                    onCheckedChange={field.onChange}
                  />
                </DaemonRow>
                {field.value && (
                  <div className="grid grid-cols-2 gap-3 px-4 pb-4 @xl:ml-[40%]">
                    <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                      {t('ui.daemon.maxSize')}
                      <Input
                        {...register('log_max_size')}
                        placeholder="10m"
                        disabled={busy}
                        aria-invalid={!!errors.log_max_size}
                        className="text-foreground"
                      />
                    </label>
                    <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                      {t('ui.daemon.maxFiles')}
                      <Input
                        {...register('log_max_file')}
                        inputMode="numeric"
                        placeholder="3"
                        disabled={busy}
                        aria-invalid={!!errors.log_max_file}
                        className="text-foreground"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
          />
        </form>
      </PageContent>
      <ConfirmDialog
        open={confirmRestart}
        onOpenChange={setConfirmRestart}
        title={t('ui.daemon.restart')}
        description={t('ui.daemon.confirmRestart')}
        confirmText={t('ui.daemon.restart')}
        onConfirm={() => {
          setConfirmRestart(false)
          void runRestart()
        }}
      />
      <DockerSudoPasswordDialog
        open={!!authorize}
        busy={busy}
        onOpenChange={(open) => {
          if (!open) setAuthorize(null)
        }}
        onSubmitPassword={(password) => authorize?.(password)}
      />
    </PageShell>
  )
}

function DaemonRow({
  label,
  hint,
  htmlFor,
  toggle,
  children,
}: {
  label: string
  hint: string
  htmlFor?: string
  toggle?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={
        toggle
          ? 'flex items-center justify-between gap-5 p-4'
          : 'grid items-center gap-3 p-4 @xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @xl:gap-6'
      }
    >
      <div className="min-w-0 space-y-1">
        <div className="text-sm font-medium text-foreground">
          {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  )
}
