import { useState } from 'react'
import { useLocation } from 'wouter'
import { useTranslation } from 'react-i18next'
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
import { taskAction } from '@/features/tasks/model/task-presentation'
import { TaskList } from '@/features/tasks/ui/task-list'
import { TaskErrorDialog } from '@/features/tasks/ui/task-error-dialog'
import { ReportDialog } from '@/features/security/ui/report-dialog'
import { CleanupResultsDialog } from '@/features/engine/ui/cleanup-results-dialog'
import { StackLogDrawer } from '@/features/stacks/ui/stack-op-log-drawer'
import { latestStackTask } from '@/features/stacks/api/use-stack-operation'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'

function TaskDetail({ task, environment, close }: { task: OperationTask; environment: string; close: () => void }) {
  if (task.kind === 'report' && task.state === 'completed' && task.reportId && task.envId)
    return <ReportDialog envId={task.envId} scanId={task.reportId} close={close} />
  if (task.kind === 'cleanup' && task.steps?.length)
    return <CleanupResultsDialog steps={task.steps} state={task.state} close={close} />
  if (task.kind === 'stack')
    return (
      <StackLogDrawer
        open
        setOpen={close}
        name={[environment, task.name].join(' · ')}
        action={taskAction(task)}
        status={task.state === 'failed' ? 'failed' : 'success'}
        text={task.output ?? ''}
        error={task.error}
      />
    )
  return <TaskErrorDialog task={task} environment={environment} close={close} />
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
    task.envId ? (environments.find((env) => env.id === task.envId)?.name ?? task.envId) : ''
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
  const action = taskAction(latest)
  const summary = [active > 1 ? active : action, t(taskStateLabels[latest.state])].join(' · ')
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
          <TaskList tasks={tasks} environment={environment} select={select} />
        </PopoverContent>
      </Popover>
      <DialogPresence>
        {detail && detail.kind !== 'image' && (
          <TaskDetail task={detail} environment={environment(detail)} close={() => setSelected('')} />
        )}
      </DialogPresence>
    </>
  )
}
