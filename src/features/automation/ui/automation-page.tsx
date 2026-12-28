import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutationState, useQuery } from '@tanstack/react-query'
import { Bell, CircleCheck, CirclePause, Clock3, Pencil, Play, Plus, Trash2, Zap } from 'lucide-react'
import { commands, type ScheduledJob, type NotificationChannelSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { LoadingState, ConfirmDialog, EmptyState, PageShell, PageContent, StatCard } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { cardShell } from '@/shared/styles/variants'
import { Button } from '@/shared/ui/button'
import { Card } from '@/shared/ui/card'
import { Switch } from '@/shared/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/shared/components/tabs'
import { AutomationDialog, type Editor } from '@/features/automation/ui/automation-dialog'
import { AutomationRow } from '@/features/automation/ui/automation-row'
import { jobOutput, jobResult } from '@/features/automation/model/job-result'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'

type Row = ScheduledJob | NotificationChannelSummary
type RowAction = { row: Row; op: 'toggle' | 'remove' | 'run' }
const mutationKey = ['automation', 'action'] as const

function rowKey(row: Row) {
  return ('job_type' in row ? 'job:' : 'channel:') + row.id
}

function RunCleanupDialog({ job, close, run }: { job: ScheduledJob; close: () => void; run: () => void }) {
  const { t } = useTranslation()
  const { environments } = useEnvironmentContext()
  const target =
    environments.find((env) => env.id === job.environment_id)?.name ?? job.environment_id ?? t('ui.automation.all')
  const prune = job.job_type === 'docker_prune'
  return (
    <ConfirmDialog
      open
      destructive
      title={job.name + ' · ' + target}
      description={
        prune
          ? t('ui.automation.pruneNote')
          : t('ui.automation.cleanupNote', { days: JSON.parse(job.config_json).retention_days ?? 30 })
      }
      confirmText={t(prune ? 'ui.automation.docker_prune' : 'ui.automation.activity_cleanup')}
      onOpenChange={(open) => {
        if (!open) close()
      }}
      onConfirm={run}
    />
  )
}

function AutomationRowActions({
  row,
  busy,
  running,
  onToggle,
  onRun,
  onEdit,
  onDelete,
}: {
  row: Row
  busy: boolean
  running: boolean
  onToggle: () => void
  onRun: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const job = 'job_type' in row
  const Icon = job ? Play : Zap
  const label = t(running ? 'ui.tasks.running' : job ? 'ui.automation.run' : 'ui.automation.test')
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Switch
        size="sm"
        aria-label={t('ui.common.enabled') + ' ' + row.name}
        checked={row.enabled}
        disabled={busy}
        onCheckedChange={onToggle}
      />
      <span aria-hidden className="mx-1 h-3.5 w-px bg-border" />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        aria-label={label}
        aria-busy={running}
        title={label}
        disabled={busy}
        onClick={onRun}
      >
        <Icon className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        aria-label={t('ui.common.edit')}
        title={t('ui.common.edit')}
        disabled={busy}
        onClick={onEdit}
      >
        <Pencil className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-destructive"
        aria-label={t('ui.common.delete')}
        title={t('ui.common.delete')}
        disabled={busy}
        onClick={onDelete}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  )
}

export function AutomationPage() {
  const { t } = useTranslation()
  const [jobs, setJobs] = useState(true)
  const [editor, setEditor] = useState<Editor>()
  const [removing, setRemoving] = useState<Row>()
  const [cleanup, setCleanup] = useState<ScheduledJob>()
  const scheduled = useQuery({
    queryKey: qk.jobs(),
    queryFn: () => commands.listScheduledJobs(),
    enabled: jobs,
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.some((job) => job.running) ? 2000 : 15000),
  })
  const channels = useQuery({
    queryKey: qk.channels(),
    queryFn: () => commands.listNotificationChannels(),
    enabled: !jobs,
  })
  const list = jobs ? scheduled : channels
  const pending = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: (mutation) => mutation.state.variables as RowAction,
  })
  const pendingOps = new Map(pending.map(({ row, op }) => [rowKey(row), op]))
  const action = useInvalidatingMutation({
    mutationKey,
    mutationFn: async ({ row, op }: RowAction) => {
      if ('job_type' in row) {
        if (op === 'run') {
          const { status, output } = await commands.runScheduledJobNow(row.id)
          const result = jobResult(status)
          toast[result.level](row.name + ' · ' + t(result.label), {
            description: jobOutput(output, status).split('\n')[0],
          })
        }
        if (op === 'remove') await commands.deleteScheduledJob(row.id)
        if (op === 'toggle') {
          const { name, job_type, environment_id, interval_secs, config_json } = row
          await commands.updateScheduledJob(row.id, {
            name,
            job_type,
            environment_id,
            interval_secs,
            config_json,
            enabled: !row.enabled,
          })
        }
      } else {
        if (op === 'run') {
          await commands.testNotificationChannel(row.id)
          toast.success(t('ui.automation.sent'))
        }
        if (op === 'remove') await commands.deleteNotificationChannel(row.id)
        if (op === 'toggle')
          await commands.updateNotificationChannel(row.id, {
            name: row.name,
            provider: row.provider,
            events: row.events,
            enabled: !row.enabled,
            endpoint: null,
          })
      }
    },
    invalidate: ({ variables: { row, op } }) => {
      if (!('job_type' in row)) return [qk.channels()]
      if (op !== 'run') return [qk.jobs()]
      const keys: (readonly string[])[] = [qk.jobs(), qk.activity()]
      if (row.environment_id) {
        if (row.job_type === 'image_update_check') keys.push(qk.imageUpdates(row.environment_id))
        if (row.job_type === 'git_sync') {
          keys.push(
            qk.stacks(row.environment_id),
            qk.containers(row.environment_id),
            qk.images(row.environment_id),
            qk.volumes(row.environment_id),
            qk.networks(row.environment_id),
            qk.externalStacks(row.environment_id),
            qk.dashboard(row.environment_id),
            qk.topology(row.environment_id)
          )
        }
        if (row.job_type === 'docker_prune') {
          keys.push(
            qk.containers(row.environment_id),
            qk.images(row.environment_id),
            qk.volumes(row.environment_id),
            qk.networks(row.environment_id),
            qk.stacks(row.environment_id),
            qk.externalStacks(row.environment_id),
            qk.dashboard(row.environment_id),
            qk.topology(row.environment_id),
            qk.dockerDiskUsage(row.environment_id),
            qk.dockerDiskDetails(row.environment_id),
            qk.hostDiskUsage(row.environment_id)
          )
        }
      }
      return keys
    },
  })
  function run(row: Row) {
    if ('job_type' in row && (row.job_type === 'docker_prune' || row.job_type === 'activity_cleanup')) {
      setCleanup(row)
    } else action.mutate({ row, op: 'run' })
  }
  // A background run or edit invalidates the scope that the user is about to confirm.
  if (
    cleanup &&
    !scheduled.data?.some((job) => job.id === cleanup.id && job.updated_at === cleanup.updated_at && !job.running)
  ) {
    setCleanup(undefined)
  }
  const totalCount = list.data?.length ?? 0
  const enabledCount = list.data?.filter((row) => row.enabled).length ?? 0
  const disabledCount = totalCount - enabledCount
  const empty = list.isSuccess && totalCount === 0
  const createButton = (
    <Button onClick={() => setEditor(jobs ? { kind: 'jobs' } : { kind: 'channels' })}>
      <Plus />
      {t(jobs ? 'ui.automation.addJob' : 'ui.automation.addChannel')}
    </Button>
  )

  return (
    <PageShell>
      <PageContent innerClassName="flex min-h-full flex-col gap-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs value={jobs ? 'jobs' : 'channels'} onValueChange={(value) => setJobs(value === 'jobs')}>
            <TabsList>
              <TabsTrigger value="jobs">
                <Clock3 />
                {t('ui.automation.jobs')}
              </TabsTrigger>
              <TabsTrigger value="channels">
                <Bell />
                {t('ui.automation.channels')}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {!empty && createButton}
        </div>

        {totalCount > 0 && (
          <div
            key={jobs ? 'job-stats' : 'channel-stats'}
            className="motion-enter grid grid-cols-2 gap-3 sm:grid-cols-3"
          >
            <StatCard
              className="col-span-2 sm:col-span-1"
              label={t(jobs ? 'ui.automation.jobs' : 'ui.automation.channels')}
              value={totalCount}
              icon={jobs ? Clock3 : Bell}
              tone="primary"
            />
            <StatCard label={t('ui.common.enabled')} value={enabledCount} icon={CircleCheck} tone="success" />
            <StatCard label={t('ui.common.disabled')} value={disabledCount} icon={CirclePause} />
          </div>
        )}

        {list.isPending ? (
          <LoadingState />
        ) : list.error ? (
          <QueryErrorAlert
            compact
            className="justify-between rounded-xl border border-destructive/30 bg-card px-4 py-3"
            error={list.error}
            onRetry={list.refetch}
          />
        ) : empty ? (
          <EmptyState
            key={jobs ? 'empty-jobs' : 'empty-channels'}
            illustration={jobs ? 'schedule' : 'alerts'}
            title={t(jobs ? 'ui.automation.jobs' : 'ui.automation.channels')}
            description={t(jobs ? 'ui.automation.noJobs' : 'ui.automation.noChannels')}
            action={createButton}
          />
        ) : (
          <Card className={`motion-enter @container divide-y divide-border ${cardShell}`}>
            {list.data.map((row) => {
              const key = rowKey(row)
              const op = pendingOps.get(key)
              const running = op === 'run' || ('job_type' in row && row.running)
              return (
                <AutomationRow key={key} row={row} running={running}>
                  <AutomationRowActions
                    row={row}
                    busy={!!op || running}
                    running={running}
                    onToggle={() => action.mutate({ row, op: 'toggle' })}
                    onRun={() => run(row)}
                    onEdit={() => setEditor('job_type' in row ? { kind: 'jobs', row } : { kind: 'channels', row })}
                    onDelete={() => setRemoving(row)}
                  />
                </AutomationRow>
              )
            })}
          </Card>
        )}
      </PageContent>
      <DialogPresence>
        {editor && <AutomationDialog editor={editor} close={() => setEditor(undefined)} />}
      </DialogPresence>
      <DialogPresence>
        {cleanup && (
          <RunCleanupDialog
            job={cleanup}
            close={() => setCleanup(undefined)}
            run={() => action.mutate({ row: cleanup, op: 'run' })}
          />
        )}
      </DialogPresence>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={() => setRemoving(undefined)}
        title={t('ui.automation.delete', { name: removing?.name })}
        destructive
        confirmText={t('ui.common.delete')}
        onConfirm={() => {
          if (removing) action.mutate({ row: removing, op: 'remove' })
        }}
      />
    </PageShell>
  )
}
