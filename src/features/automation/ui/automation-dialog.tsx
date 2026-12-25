import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Clock3 } from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { commands, type ScheduledJob, type NotificationChannelSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { FilterSelect } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Input } from '@/shared/ui/input'
import { Button } from '@/shared/ui/button'
import { events, jobTypes, intervals, providers, labels } from '@/features/automation/model/options'

export type Editor = { kind: 'jobs'; row?: ScheduledJob } | { kind: 'channels'; row?: NotificationChannelSummary }

function JobFields({ row }: { row?: ScheduledJob }) {
  const { t } = useTranslation()
  const { environments, active } = useEnvironmentContext()
  const [kind, setKind] = useState(row?.job_type ?? jobTypes[0])
  const cleanup = kind === 'activity_cleanup'
  const defaultEnvironment = (isCleanup: boolean) => row?.environment_id ?? (isCleanup ? '' : (active?.id ?? ''))
  const [environment, setEnvironment] = useState(defaultEnvironment(cleanup))
  const [interval, setIntervalValue] = useState(String(row?.interval_secs ?? 3600))
  const intervalOptions = Object.entries(intervals).map(([value, label]) => ({ value, label }))
  if (row && !intervals[row.interval_secs]) {
    intervalOptions.unshift({ value: String(row.interval_secs), label: row.interval_secs + 's' })
  }
  const config = JSON.parse(row?.config_json ?? '{}')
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
            if (cleanup !== nextCleanup) setEnvironment(defaultEnvironment(nextCleanup))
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
          onValueChange={setEnvironment}
          options={[
            { value: '', label: t(cleanup ? 'ui.automation.all' : 'ui.common.selectPlaceholder') },
            ...environments.map(({ id, name }) => ({ value: id, label: name })),
          ]}
        />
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
        <label>
          {t('ui.automation.retention')}
          <Input
            required
            name="retention_days"
            placeholder="30"
            type="number"
            min="1"
            defaultValue={config.retention_days ?? 30}
          />
        </label>
      )}
      {kind === 'git_sync' && (
        <label>
          {t('ui.automation.stack')}
          <Input name="stack_id" placeholder={t('ui.placeholders.stackId')} defaultValue={config.stack_id ?? ''} />
        </label>
      )}
      {kind === 'docker_prune' && <p className="text-amber-700 dark:text-amber-400">{t('ui.automation.pruneNote')}</p>}
    </>
  )
}

function ChannelFields({ row }: { row?: NotificationChannelSummary }) {
  const { t } = useTranslation()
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
      <label>
        {t('ui.automation.endpoint')}
        <Input
          type="url"
          name="endpoint"
          required={!row}
          spellCheck={false}
          autoComplete="off"
          placeholder={row ? t('ui.automation.keep') : 'https://example.org/webhook'}
        />
      </label>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-2">{t('ui.automation.events')}</legend>
        {events.map((key) => (
          <label key={key} className="flex items-center gap-2">
            <input type="checkbox" name="events" value={key} defaultChecked={row?.events.includes(key) ?? true} />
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
  const save = useInvalidatingMutation({
    gcTime: 0,
    mutationFn: async (form: FormData) => {
      const read = (key: string) => String(form.get(key) ?? '').trim()
      const base = { name: read('name'), enabled: row?.enabled ?? true }
      if (editor.kind === 'jobs') {
        const job_type = read('job_type')
        const config =
          job_type === 'activity_cleanup'
            ? { retention_days: Number(read('retention_days')) }
            : job_type === 'git_sync'
              ? { stack_id: read('stack_id') || undefined }
              : job_type === editor.row?.job_type
                ? JSON.parse(editor.row.config_json)
                : {}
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
          <Button type="submit" form={id} disabled={save.isPending}>
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <form
        id={id}
        className="grid gap-4 text-xs [&_label]:space-y-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate(new FormData(event.currentTarget))
        }}
      >
        <label>
          {t('ui.common.name')}
          <Input
            name="name"
            placeholder={t(jobs ? 'ui.placeholders.jobName' : 'ui.placeholders.channelName')}
            defaultValue={row?.name}
            required
            pattern=".*\S.*"
          />
        </label>
        {editor.kind === 'jobs' ? <JobFields row={editor.row} /> : <ChannelFields row={editor.row} />}
      </form>
    </StandardDialog>
  )
}
