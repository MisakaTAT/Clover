import { useState } from 'react'
import { useLocation } from 'wouter'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ListTodo, Loader2 } from 'lucide-react'
import { useAppStoreSyncing } from '@/features/appstore/api/use-appstore'
import { useTransfers } from '@/features/files/api/use-transfers'
import { clearFinished, isActive, useImageTasks } from '@/features/images/model/image-tasks'
import { ImageTaskRow } from '@/features/images/ui/image-task-row'
import { usePendingReports } from '@/features/security/model/use-pending-reports'
import { useStackLog } from '@/features/stacks/api/use-stack-operation'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { resourcePath } from '@/shared/lib/workspace-nav'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'

export function WorkspaceTasks({ envId }: { envId: string }) {
  const { t } = useTranslation()
  const [location, navigate] = useLocation()
  const params = usePageParams()
  const [open, setOpen] = useState(false)
  const images = useImageTasks(envId)
  const { log, stream } = useStackLog(envId)
  const volumes = useTransfers(envId)
  const files = useTransfers(envId, false)
  const reports = usePendingReports(envId)
  const syncing = useAppStoreSyncing()
  const deploying = log?.status === 'inProgress'
  const active =
    images.filter(isActive).length + Number(deploying) + volumes.size + files.size + reports.length + Number(syncing)
  const finished = images.some((item) => !isActive(item)) || (log && !deploying)
  if (!active && !finished) return null

  function go(path: string, task?: string) {
    setOpen(false)
    if (!task) return navigate(path)
    const next = new URLSearchParams(path === location ? params : undefined)
    next.set('task', task)
    navigate(path + '?' + next)
  }
  const rows = [
    ...Array.from(files, ([name, kind]) => ({
      label: t(kind === 'upload' ? 'ui.files.upload' : 'ui.files.download'),
      name,
      path: environmentPath(envId, 'containers', name) + '?tab=files',
    })),
    ...Array.from(volumes, ([name, kind]) => ({
      label: t(`ui.files.${kind}`),
      name,
      path: resourcePath(envId, 'volumes', name),
    })),
    ...reports.map((name) => ({ label: t('ui.security.report'), name, path: resourcePath(envId, 'images', name) })),
    ...(syncing
      ? [{ label: t('ui.appStore.syncing'), name: t('ui.nav.templates'), path: environmentPath(envId, 'templates') }]
      : []),
  ]
  const title = t('ui.topbar.tasks')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        title={title}
        aria-label={title}
        className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground tabular-nums hover:bg-muted data-popup-open:bg-muted"
      >
        <ListTodo className="size-4" />
        {active > 0 && <span className="font-medium text-primary">{active}</span>}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[26rem] max-w-(--available-width) gap-0 p-0">
        <div className="flex h-11 items-center justify-between border-b px-3">
          <PopoverTitle>{title}</PopoverTitle>
          {finished && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                clearFinished(envId)
                if (stream.getLog()?.status !== 'inProgress') stream.clear()
                if (!active) setOpen(false)
              }}
            >
              {t('ui.images.clearFinished')}
            </Button>
          )}
        </div>
        <div className="max-h-[min(52vh,26rem)] divide-y overflow-y-auto overscroll-contain px-2 py-1">
          {rows.map(({ label, name, path }) => (
            <button
              key={path}
              type="button"
              onClick={() => go(path)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-3 text-left text-xs hover:bg-muted/60"
            >
              <span className="shrink-0 text-muted-foreground">{label}</span>
              <span className="flex-1 truncate" title={name}>
                {name}
              </span>
              <Loader2 className="size-3.5 animate-spin text-primary" />
              <ChevronRight className="size-3.5 text-muted-foreground" />
            </button>
          ))}
          {log && (
            <button
              type="button"
              onClick={() => go(environmentPath(envId, 'stacks', log.stack.id), log.stack.id)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-3 text-left text-xs hover:bg-muted/60"
            >
              <span className="shrink-0 text-muted-foreground">
                {t(log.action === 'restart' ? 'ui.containers.restart' : `ui.stacks.${log.action}`)}
              </span>
              <span className="flex-1 truncate font-mono" title={log.stack.name}>
                {log.stack.name}
              </span>
              <span
                className={
                  log.status === 'failed' ? 'text-destructive' : deploying ? 'text-primary' : 'text-emerald-600'
                }
              >
                {t(`ui.stacks.${log.status}`)}
              </span>
              <ChevronRight className="size-3.5 text-muted-foreground" />
            </button>
          )}
          {images.map((task) => (
            <ImageTaskRow key={task.id} item={task} select={(id) => go(environmentPath(envId, 'images'), id)} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
