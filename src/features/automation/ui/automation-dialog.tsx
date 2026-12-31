import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Clock3 } from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { useGitStacks } from '@/features/gitops/api/use-git-stacks'
import { commands, type ScheduledJob, type NotificationChannelSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { FilterSelect, MonoInput, MonoTextarea } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Input } from '@/shared/ui/input'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { events, jobTypes, intervals, providers, labels } from '@/features/automation/model/options'

export type Editor = { kind: 'jobs'; row?: ScheduledJob } | { kind: 'channels'; row?: NotificationChannelSummary }

type AutomationFieldKey = 'name' | 'environment_id' | 'retention_days' | 'endpoint'
type AutomationErrors = Partial<Record<AutomationFieldKey, string>>

function JobFields({
  row,
  errors,
  clearError,
  onInvalidStackChange,
}: {
  row?: ScheduledJob
  errors: AutomationErrors
  clearError: (key: AutomationFieldKey) => void
  onInvalidStackChange: (invalid: boolean) => void
}) {
  const { t } = useTranslation()
  const fieldId = useId()
  const { environments, active } = useEnvironmentContext()
  const [kind, setKind] = useState(row?.job_type ?? jobTypes[0])
  const cleanup = kind === 'activity_cleanup'
  const defaultEnvironment = (isCleanup: boolean) => row?.environment_id ?? (isCleanup ? '' : (active?.id ?? ''))
  const [environment, setEnvironment] = useState(defaultEnvironment(cleanup))
  const [config] = useState(() => JSON.parse(row?.config_json ?? '{}'))
  const [stackId, setStackId] = useState<string>(config.stack_id ?? '')
  const git = useGitStacks(environment, kind === 'git_sync')
  const stackUnavailable =
    kind === 'git_sync' &&
    git.isSuccess &&
    !!stackId &&
    !(git.data ?? []).some(({ binding }) => binding.stack_id === stackId)
  useEffect(() => {
    onInvalidStackChange(stackUnavailable)
  }, [onInvalidStackChange, stackUnavailable])
  const changeEnvironment = (next: string) => {
    if (next !== environment) setStackId('')
    setEnvironment(next)
    clearError('environment_id')
  }
  const [interval, setIntervalValue] = useState(String(row?.interval_secs ?? 3600))
  const intervalOptions = Object.entries(intervals).map(([value, label]) => ({ value, label }))
  if (row && !intervals[row.interval_secs]) {
    intervalOptions.unshift({ value: String(row.interval_secs), label: row.interval_secs + 's' })
  }
  return (
    <>
      <div className="grid gap-1.5">
        {t('ui.automation.type')}
        <FilterSelect
          size="default"
          className="w-full"
          name="job_type"
          label={t('ui.automation.type')}
          value={kind}
          onValueChange={(next) => {
            const nextCleanup = next === 'activity_cleanup'
            if (cleanup !== nextCleanup) changeEnvironment(defaultEnvironment(nextCleanup))
            clearError('environment_id')
            clearError('retention_days')
            setKind(next)
          }}
          options={jobTypes.map((value) => ({ value, label: t(labels[value]) }))}
        />
      </div>
      <div className="grid gap-1.5">
        {t('ui.nav.environments')}
        <FilterSelect
          size="default"
          className="w-full"
          name="environment_id"
          label={t('ui.nav.environments')}
          required={!cleanup}
          value={environment}
          onValueChange={changeEnvironment}
          options={[
            { value: '', label: t(cleanup ? 'ui.automation.all' : 'ui.common.selectPlaceholder') },
            ...environments.map(({ id, name }) => ({ value: id, label: name })),
          ]}
        />
        {errors.environment_id && (
          <p id={fieldId + '-env-error'} role="alert" className="text-xs text-destructive">
            {errors.environment_id}
          </p>
        )}
      </div>
      <div className="grid gap-1.5">
        {t('ui.automation.interval')}
        <FilterSelect
          size="default"
          className="w-full"
          name="interval_secs"
          label={t('ui.automation.interval')}
          value={interval}
          onValueChange={setIntervalValue}
          options={intervalOptions}
        />
      </div>
      {cleanup && (
        <label className="grid gap-1.5">
          {t('ui.automation.retention')}
          <Input
            required
            name="retention_days"
            placeholder="30"
            type="number"
            min="1"
            aria-invalid={!!errors.retention_days}
            aria-describedby={errors.retention_days ? fieldId + '-retention-error' : undefined}
            className="tabular-nums"
            defaultValue={config.retention_days ?? 30}
            onChange={() => clearError('retention_days')}
          />
          {errors.retention_days && (
            <p id={fieldId + '-retention-error'} role="alert" className="text-xs text-destructive">
              {errors.retention_days}
            </p>
          )}
        </label>
      )}
      {kind === 'git_sync' && (
        <div className="grid gap-1.5">
          {t('ui.automation.stack')}
          <FilterSelect
            size="default"
            className="w-full min-w-0"
            label={t('ui.automation.stack')}
            disabled={!environment}
            loading={git.isLoading}
            placeholder={t('ui.automation.stackUnavailable')}
            value={stackId}
            onValueChange={(next) => {
              setStackId(next)
              onInvalidStackChange(false)
            }}
            options={[
              { value: '', label: t('ui.automation.allGitStacks') },
              ...(git.data ?? []).map(({ binding, stack_name }) => ({
                value: binding.stack_id,
                label: `${stack_name} (${binding.branch})`,
              })),
            ]}
          />
          {/* Keep the saved scope while bindings are loading or unavailable. */}
          <input type="hidden" name="stack_id" value={stackId} />
          {stackUnavailable && (
            <p role="alert" className="text-xs text-destructive">
              {t('ui.automation.stackUnavailable')}
            </p>
          )}
          {git.error && (
            <p role="alert" className="text-xs text-destructive">
              {getErrorMessage(git.error)}
            </p>
          )}
        </div>
      )}
      {kind === 'image_update_check' && (
        <label className="grid gap-1.5">
          {t('ui.automation.images')}
          <MonoTextarea
            name="images"
            className="text-xs md:text-xs"
            defaultValue={config.images?.join('\n') ?? ''}
            placeholder={t('ui.automation.imagesPlaceholder')}
          />
        </label>
      )}
      {kind === 'docker_prune' && <p className="text-amber-700 dark:text-amber-400">{t('ui.automation.pruneNote')}</p>}
    </>
  )
}

function ChannelFields({
  row,
  errors,
  clearError,
}: {
  row?: NotificationChannelSummary
  errors: AutomationErrors
  clearError: (key: AutomationFieldKey) => void
}) {
  const { t } = useTranslation()
  const fieldId = useId()
  const [provider, setProvider] = useState(row?.provider ?? 'webhook')
  return (
    <>
      <div className="grid gap-1.5">
        {t('ui.automation.provider')}
        <FilterSelect
          size="default"
          className="w-full"
          name="provider"
          label={t('ui.automation.provider')}
          value={provider}
          onValueChange={setProvider}
          options={Object.entries(providers).map(([value, label]) => ({ value, label }))}
        />
      </div>
      <label className="grid gap-1.5">
        {t('ui.automation.endpoint')}
        <MonoInput
          type="url"
          name="endpoint"
          required={!row}
          aria-invalid={!!errors.endpoint}
          aria-describedby={errors.endpoint ? fieldId + '-endpoint-error' : undefined}
          autoComplete="off"
          placeholder={row ? t('ui.automation.keep') : 'https://example.org/webhook'}
          onChange={() => clearError('endpoint')}
        />
        {errors.endpoint && (
          <p id={fieldId + '-endpoint-error'} role="alert" className="text-xs text-destructive">
            {errors.endpoint}
          </p>
        )}
      </label>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-2">{t('ui.automation.events')}</legend>
        {events.map((key) => (
          <label key={key} className="flex cursor-pointer items-center gap-2">
            <Checkbox name="events" value={key} defaultChecked={row?.events.includes(key) ?? true} />
            {t(labels[key])}
          </label>
        ))}
      </fieldset>
    </>
  )
}

export function AutomationDialog({ editor, close }: { editor: Editor; close: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const jobs = editor.kind === 'jobs'
  const { row } = editor
  const [invalidStack, setInvalidStack] = useState(false)
  const [errors, setErrors] = useState<AutomationErrors>({})
  function clearError(key: AutomationFieldKey) {
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev))
  }
  const save = useInvalidatingMutation({
    gcTime: 0,
    mutationFn: async (form: FormData) => {
      const read = (key: string) => String(form.get(key) ?? '').trim()
      const base = { name: read('name'), enabled: row?.enabled ?? true }
      if (editor.kind === 'jobs') {
        const job_type = read('job_type')
        let config = {}
        if (job_type === 'activity_cleanup') {
          config = { retention_days: Number(read('retention_days')) }
        } else if (job_type === 'git_sync') {
          config = { stack_id: read('stack_id') || undefined }
        } else if (job_type === 'image_update_check') {
          const images = read('images')
            .split(/[,\n]/)
            .map((image) => image.trim())
            .filter(Boolean)
          if (images.length) config = { images }
        }
        const input = {
          ...base,
          job_type,
          environment_id: read('environment_id') || null,
          interval_secs: Number(read('interval_secs')),
          config_json: JSON.stringify(config),
        }
        if (row) await commands.updateScheduledJob(row.id, input)
        else await commands.createScheduledJob(input)
      } else {
        const input = {
          ...base,
          provider: read('provider'),
          endpoint: read('endpoint'),
          events: form.getAll('events').map(String),
        }
        if (row) await commands.updateNotificationChannel(row.id, { ...input, endpoint: input.endpoint || null })
        else await commands.createNotificationChannel(input)
      }
    },
    invalidate: [jobs ? qk.jobs() : qk.channels()],
    onSuccess: close,
  })
  return (
    <StandardDialog
      open
      title={
        jobs
          ? t(row ? 'ui.automation.editJob' : 'ui.automation.addJob')
          : t(row ? 'ui.automation.editChannel' : 'ui.automation.addChannel')
      }
      icon={jobs ? Clock3 : Bell}
      widthClassName="w-[min(500px,94vw)] min-w-0"
      onOpenChange={(open) => {
        if (!open) close()
      }}
      disableClose={save.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={save.isPending} onClick={close}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={id} disabled={save.isPending || invalidStack}>
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <form
        id={id}
        noValidate
        className="grid gap-4 text-xs"
        onSubmit={(event) => {
          event.preventDefault()
          if (invalidStack) return
          const form = new FormData(event.currentTarget)
          const read = (key: string) => String(form.get(key) ?? '').trim()
          const nextErrors: AutomationErrors = {}
          if (!read('name')) nextErrors.name = t('ui.validation.nameRequired')
          if (editor.kind === 'jobs') {
            const jobType = read('job_type')
            if (jobType !== 'activity_cleanup' && !read('environment_id')) {
              nextErrors.environment_id = t('ui.validation.environmentRequired')
            }
            if (jobType === 'activity_cleanup') {
              const days = Number(read('retention_days'))
              if (!Number.isInteger(days) || days < 1) {
                nextErrors.retention_days = t('ui.validation.retentionDaysMin')
              }
            }
          } else {
            const endpoint = read('endpoint')
            if ((!row && !endpoint) || (endpoint && !/^[a-z][a-z\d+.-]*:\/\/\S+/i.test(endpoint))) {
              nextErrors.endpoint = t('ui.validation.endpointInvalid')
            }
          }
          if (Object.keys(nextErrors).length) {
            setErrors(nextErrors)
            return
          }
          setErrors({})
          save.mutate(form)
        }}
      >
        <label className="grid gap-1.5">
          {t('ui.common.name')}
          <Input
            name="name"
            placeholder={t(jobs ? 'ui.placeholders.jobName' : 'ui.placeholders.channelName')}
            defaultValue={row?.name}
            required
            pattern=".*\S.*"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? id + '-name-error' : undefined}
            onChange={() => clearError('name')}
          />
          {errors.name && (
            <p id={id + '-name-error'} role="alert" className="text-xs text-destructive">
              {errors.name}
            </p>
          )}
        </label>
        {editor.kind === 'jobs' ? (
          <JobFields row={editor.row} errors={errors} clearError={clearError} onInvalidStackChange={setInvalidStack} />
        ) : (
          <ChannelFields row={editor.row} errors={errors} clearError={clearError} />
        )}
      </form>
    </StandardDialog>
  )
}
