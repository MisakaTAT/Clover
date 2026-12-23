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
  useDockerDaemonSettings,
  useRestartDockerDaemon,
  useUpdateDockerDaemonSettings,
} from '@/features/engine/api/use-docker-access'
import DockerSudoPasswordDialog from '@/features/engine/ui/docker-sudo-password-dialog'
import { Loader2, RotateCcw, Save, Undo2 } from 'lucide-react'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Checkbox } from '@/shared/ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from '@/shared/ui/field'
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
  const busy = saving || restarting
  const logRotation = daemonForm.watch('log_rotation')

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
      await restartDaemon.mutateAsync(password ?? null)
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
            onClick={() => setConfirmRestart(true)}
            disabled={busy || dirty}
            title={dirty ? t('ui.daemon.saveFirst') : undefined}
          >
            {restarting ? <Loader2 className="animate-spin" /> : <RotateCcw />}
            {t(restarting ? 'ui.daemon.restarting' : 'ui.daemon.restart')}
          </Button>
        }
        right={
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
            <Button type="submit" variant="outline" form={`${daemonFormId}-daemon`} disabled={busy || !dirty}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />}
              {t('ui.common.save')}
            </Button>
          </ButtonGroup>
        }
      />
      <PageContent>
        <form id={`${daemonFormId}-daemon`} onSubmit={submit()} className="contents">
          <FieldGroup className="gap-3">
            <SettingsCard>
              <div className="text-sm font-medium text-foreground">{t('ui.daemon.mirrors')}</div>
              <div className="mt-1 text-xs text-muted-foreground">{t('ui.daemon.mirrorsHint')}</div>
              <div className="mt-3">
                <Controller
                  control={daemonForm.control}
                  name="mirrorText"
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldContent>
                        <Textarea
                          {...field}
                          placeholder={'https://docker.1panel.live\nhttps://mirror.example.com'}
                          className="h-24 resize-none"
                          disabled={busy}
                          aria-invalid={fieldState.invalid}
                        />
                      </FieldContent>
                    </Field>
                  )}
                />
              </div>
            </SettingsCard>

            <div className="grid gap-4 lg:grid-cols-2">
              <SettingsCard>
                <Controller
                  control={daemonForm.control}
                  name="live_restore"
                  render={({ field }) => (
                    <Field>
                      <FieldLabel className="text-sm font-medium text-foreground">Live restore</FieldLabel>
                      <FieldDescription>{t('ui.daemon.liveRestoreHint')}</FieldDescription>
                      <FieldContent className="mt-3">
                        <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                          <Checkbox
                            checked={field.value}
                            disabled={busy}
                            onCheckedChange={(c) => field.onChange(c === true)}
                          />
                          {field.value ? t('ui.common.enabled') : t('ui.common.disabled')}
                        </label>
                      </FieldContent>
                    </Field>
                  )}
                />
              </SettingsCard>

              <SettingsCard>
                <Controller
                  control={daemonForm.control}
                  name="cgroup_driver"
                  render={({ field }) => (
                    <Field>
                      <FieldLabel className="text-sm font-medium text-foreground">cgroup driver</FieldLabel>
                      <FieldDescription>
                        {t('ui.daemon.cgroupCurrent', { driver: data.cgroup_driver || t('ui.common.default') })}
                      </FieldDescription>
                      <FieldContent className="mt-3">
                        <RadioGroup
                          value={field.value === '' ? 'default' : field.value}
                          onValueChange={(v) => field.onChange(v === 'default' ? '' : v)}
                          disabled={busy}
                          className="flex flex-row flex-wrap items-center gap-x-5 gap-y-2"
                        >
                          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                            <RadioGroupItem value="default" id={`${daemonFormId}-cgroup-default`} />
                            {t('ui.common.default')}
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                            <RadioGroupItem value="systemd" id={`${daemonFormId}-cgroup-systemd`} />
                            systemd
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                            <RadioGroupItem value="cgroupfs" id={`${daemonFormId}-cgroup-cgroupfs`} />
                            cgroupfs
                          </label>
                        </RadioGroup>
                      </FieldContent>
                    </Field>
                  )}
                />
              </SettingsCard>
            </div>

            <SettingsCard>
              <Controller
                control={daemonForm.control}
                name="socket_path"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel className="text-sm font-medium text-foreground">{t('ui.daemon.socketPath')}</FieldLabel>
                    <FieldDescription>{t('ui.daemon.socketHint')}</FieldDescription>
                    <FieldContent className="mt-3">
                      <Input
                        {...field}
                        placeholder="unix:///var/run/docker.sock"
                        disabled={busy}
                        aria-invalid={fieldState.invalid}
                      />
                    </FieldContent>
                  </Field>
                )}
              />
            </SettingsCard>

            <SettingsCard>
              <Controller
                control={daemonForm.control}
                name="log_rotation"
                render={({ field }) => (
                  <Field>
                    <FieldLabel className="text-sm font-medium text-foreground">
                      {t('ui.daemon.logRotation')}
                    </FieldLabel>
                    <FieldContent className="mt-3">
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                        <Checkbox
                          checked={field.value}
                          disabled={busy}
                          onCheckedChange={(c) => field.onChange(c === true)}
                        />
                        {t('ui.daemon.enableLogRotation')}
                      </label>
                      {logRotation ? (
                        <div className="mt-2 grid grid-cols-2 gap-3">
                          <Controller
                            control={daemonForm.control}
                            name="log_max_size"
                            render={({ field: f, fieldState }) => (
                              <Field data-invalid={fieldState.invalid}>
                                <FieldContent>
                                  <Input {...f} placeholder="10m" disabled={busy} aria-invalid={fieldState.invalid} />
                                </FieldContent>
                              </Field>
                            )}
                          />
                          <Controller
                            control={daemonForm.control}
                            name="log_max_file"
                            render={({ field: f, fieldState }) => (
                              <Field data-invalid={fieldState.invalid}>
                                <FieldContent>
                                  <Input {...f} placeholder="3" disabled={busy} aria-invalid={fieldState.invalid} />
                                </FieldContent>
                              </Field>
                            )}
                          />
                        </div>
                      ) : null}
                    </FieldContent>
                  </Field>
                )}
              />
            </SettingsCard>
          </FieldGroup>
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

function SettingsCard({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-border bg-card p-5">{children}</div>
}
