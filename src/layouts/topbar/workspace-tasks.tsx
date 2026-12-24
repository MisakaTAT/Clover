import { useState } from 'react'
import { useLocation } from 'wouter'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ListTodo } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import {
  taskStateLabels,
  clearFinished,
  isActive,
  useTasks,
  type Task,
  type OperationTask,
} from '@/features/tasks/model/tasks'
import { statusButton } from '@/layouts/topbar/status-button'
import { DynamicTaskIcon } from '@/features/tasks/ui/dynamic-task-icon'
import { TaskStatus } from '@/features/tasks/ui/task-status'
import { TaskState } from '@/features/images/ui/image-task-row'
import { titles, label, checkSummary } from '@/features/images/model/image-task-labels'
import { ReportDialog } from '@/features/security/ui/report-dialog'
import { CleanupResultsDialog } from '@/features/engine/ui/cleanup-results-dialog'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { StackLogDrawer } from '@/features/stacks/ui/stack-op-log-drawer'
import { latestStackTask } from '@/features/stacks/api/use-stack-operation'
import { formatBytes } from '@/shared/lib/format'
import { getErrorMessage, getErrorDescription } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'

function progress(task: OperationTask) {
  if (task.kind === 'templates' && task.sync?.percent != null) return Math.round(task.sync.percent) + '%'
  if (task.kind === 'transfer' && task.bytes != null)
    return task.total ? Math.round((task.bytes / task.total) * 100) + '%' : formatBytes(task.bytes)
  if (task.kind === 'cleanup' && task.steps)
    return (
      task.steps.filter((step) => step.status === 'success' || step.status === 'failed').length +
      ' / ' +
      task.steps.length
    )
}
function TaskDetail({ task, environment, close }: { task: OperationTask; environment: string; close: () => void }) {
  const { t } = useTranslation()
  if (task.kind === 'report' && task.reportId && task.envId)
    return <ReportDialog envId={task.envId} scanId={task.reportId} close={close} />
  if (task.kind === 'cleanup' && task.steps?.length)
    return <CleanupResultsDialog steps={task.steps} state={task.state} close={close} />
  if (task.kind === 'stack')
    return (
      <StackLogDrawer
        open
        setOpen={close}
        name={[environment, task.name].join(' · ')}
        action={t(task.title)}
        status={task.state === 'failed' ? 'failed' : 'success'}
        text={task.output ?? ''}
        error={task.error}
      />
    )
  return (
    <StandardDialog
      open
      onOpenChange={close}
      icon={ListTodo}
      title={t(task.title)}
      headerActions={<TaskStatus state={task.state} label={task.state === 'running' ? progress(task) : undefined} />}
      widthClassName="w-[min(600px,94vw)]"
      footer={
        <div className="flex justify-end">
          <Button onClick={close}>{t(isActive(task) ? 'ui.images.background' : 'ui.common.close')}</Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm wrap-anywhere select-text">
        <p className="text-xs text-muted-foreground">{environment}</p>
        {task.kind === 'transfer' ? (
          <>
            <p className="font-mono text-xs">
              {task.target} · {task.path}
            </p>
            {task.bytes != null && (
              <p>
                {formatBytes(task.bytes)}
                {task.total != null ? ' / ' + formatBytes(task.total) : ''}
              </p>
            )}
          </>
        ) : (
          task.name && <p>{task.name}</p>
        )}
        {task.kind === 'git' && task.result && (
          <p>
            {t(task.result.deployed ? 'ui.gitops.deployed' : 'ui.gitops.unchanged')} ·{' '}
            {task.result.current_commit.slice(0, 12)}
          </p>
        )}
        {task.kind === 'templates' && (
          <p>
            {task.sync?.total_objects
              ? t('ui.appStore.objectCount', { received: task.sync.received_objects, total: task.sync.total_objects })
              : t('ui.nav.templates')}
          </p>
        )}
        {task.error != null && (
          <p role="alert" className="text-xs whitespace-pre-wrap text-destructive">
            {[getErrorMessage(task.error), getErrorDescription(task.error)].filter(Boolean).join('\n')}
          </p>
        )}
      </div>
    </StandardDialog>
  )
}

export function WorkspaceTasks() {
  const { t } = useTranslation()
  const { environments } = useEnvironmentContext()
  const [location, navigate] = useLocation()
  const params = usePageParams()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState('')
  const tasks = useTasks()
  if (!tasks.length) return null
  const active = tasks.filter(isActive).length
  const detail = tasks.find((task) => task.id === selected)
  const environment = (task: Task) =>
    task.envId ? (environments.find((env) => env.id === task.envId)?.name ?? task.envId) : t('ui.activity.global')
  function go(path: string, id: string) {
    const next = new URLSearchParams(location === path ? params : undefined)
    next.set('task', id)
    navigate(path + '?' + next)
  }
  function select(task: Task) {
    setOpen(false)
    if (task.kind === 'image') return go(environmentPath(task.envId, 'images'), task.id)
    if (task.kind === 'stack' && task.envId && latestStackTask(client, task.envId) === task.id)
      return go(environmentPath(task.envId, 'stacks', task.stackId), task.stackId)
    setSelected(task.id)
  }
  const title = t('ui.tasks.title')
  const latest = tasks[0]
  const tone = active
    ? 'busy'
    : latest.state === 'failed'
      ? 'error'
      : latest.state === 'partial'
        ? 'warning'
        : latest.state === 'completed'
          ? 'success'
          : 'neutral'
  const summary = t(taskStateLabels[latest.state]) + (active ? ' · ' + active : '')
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          data-tasks=""
          title={title + ' · ' + summary}
          aria-label={title}
          aria-description={summary}
          className={statusButton({ tone })}
        >
          <DynamicTaskIcon running={active > 0} />
          {active > 0 && active}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={8}
          className="w-[28rem] max-w-(--available-width) gap-0 overflow-hidden p-0"
        >
          <div className="flex h-11 items-center justify-between border-b px-3">
            <PopoverTitle>{title}</PopoverTitle>
            {active < tasks.length && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  clearFinished()
                  if (!active) setOpen(false)
                }}
              >
                {t('ui.tasks.clearFinished')}
              </Button>
            )}
          </div>
          <div className="max-h-[min(52vh,26rem)] divide-y overflow-y-auto overscroll-contain">
            {tasks.map((task) => {
              const action = task.kind === 'image' ? t(titles[task.request.kind]) : t(task.title)
              const results = task.kind === 'image' ? task.progress.read().results : undefined
              const name =
                task.kind === 'image'
                  ? task.request.kind === 'check' && results
                    ? checkSummary(results, task.request.images.length)
                    : label(task.request)
                  : task.kind === 'templates'
                    ? t('ui.nav.templates')
                    : task.kind === 'cleanup'
                      ? t('ui.dashboard.usage')
                      : task.name
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => select(task)}
                  className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left text-xs hover:bg-muted/60"
                >
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="block truncate font-medium" title={name}>
                      {name}
                    </span>
                    <span className="block truncate text-muted-foreground">
                      {environment(task)} · {action}
                    </span>
                  </span>
                  {task.kind === 'image' ? (
                    <TaskState task={task} />
                  ) : (
                    <TaskStatus state={task.state} label={task.state === 'running' ? progress(task) : undefined} />
                  )}
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                </button>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>
      {detail && detail.kind !== 'image' && (
        <TaskDetail task={detail} environment={environment(detail)} close={() => setSelected('')} />
      )}
    </>
  )
}
