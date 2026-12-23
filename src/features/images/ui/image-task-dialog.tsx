import type { ImageOperation } from '@/types/app-bindings'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Ban, CheckCircle2, ChevronRight, CircleAlert, ListTodo, Loader2, RotateCw } from 'lucide-react'
import { isActive, type ImageTask } from '@/features/images/model/image-tasks'
import { ImagePullProgressPanel } from '@/features/images/ui/image-pull-progress'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { getErrorDescription, getErrorMessage } from '@/shared/lib/errors'

const titles = {
  pull: 'ui.images.pull',
  push: 'ui.images.push',
  build: 'ui.images.build',
  import: 'ui.images.importTitle',
  export: 'ui.images.exportTitle',
} as const
const states = {
  running: 'ui.images.running',
  cancelling: 'ui.images.cancelling',
  cancelled: 'ui.images.cancelled',
  failed: 'ui.images.failed',
  completed: 'ui.images.completed',
} as const

function label(request: ImageOperation) {
  return request.kind === 'import' ? request.path : request.image
}

function exportPath({ directory, file_name }: Extract<ImageOperation, { kind: 'export' }>) {
  const separator = directory.includes('\\') ? '\\' : '/'
  const name = /\.tar$/i.test(file_name) ? file_name : file_name + '.tar'
  return directory.replace(/[\\/]$/, '') + separator + name
}

function TaskState({ task, compact = false }: { task: ImageTask; compact?: boolean }) {
  const { t } = useTranslation()
  const { pull, transfer } = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  const percent = pull?.percent ?? (transfer?.percent === 100 ? null : transfer?.percent)
  const active = isActive(task)
  const Icon = active
    ? Loader2
    : task.state === 'completed'
      ? CheckCircle2
      : task.state === 'failed'
        ? CircleAlert
        : Ban
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums">
      <Icon
        className={
          active
            ? 'size-3.5 shrink-0 animate-spin text-primary'
            : task.state === 'completed'
              ? 'size-3.5 text-emerald-500'
              : task.state === 'failed'
                ? 'size-3.5 text-destructive'
                : 'size-3.5 text-muted-foreground'
        }
      />
      <span className="truncate">
        {task.state === 'running' && percent != null
          ? Math.round(percent) + '%'
          : compact && task.state === 'running'
            ? t(titles[task.request.kind])
            : t(states[task.state])}
      </span>
    </span>
  )
}

export function ImageTaskButton({ task, open }: { task: ImageTask; open: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className="flex max-w-full cursor-pointer items-center"
      title={t(titles[task.request.kind]) + ' · ' + label(task.request)}
      onClick={() => open(task.id)}
    >
      <TaskState task={task} compact />
    </button>
  )
}

function Output({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <pre
      ref={ref}
      onScroll={(event) => {
        const el = event.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
      className="max-h-[38vh] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap select-text"
    >
      {text}
    </pre>
  )
}

function Detail({ task }: { task: ImageTask }) {
  const { t } = useTranslation()
  const { request, error } = task
  const { pull, log, transfer } = useSyncExternalStore(task.progress.subscribe, task.progress.read)
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-3 text-sm font-medium">
        {t(titles[request.kind])}
        <TaskState task={task} />
      </div>
      {pull ? (
        <ImagePullProgressPanel progress={pull} />
      ) : (
        <div className="space-y-1 font-mono text-xs wrap-anywhere select-text">
          <p>{label(request)}</p>
          {request.kind === 'export' && <p className="text-muted-foreground">{exportPath(request)}</p>}
          {request.kind === 'build' && request.options.context.kind === 'archive' && (
            <p className="text-muted-foreground">{request.options.context.path}</p>
          )}
        </div>
      )}
      {transfer && (
        <div className="space-y-2 text-xs text-muted-foreground tabular-nums">
          {request.kind === 'build' && <span className="mr-2">{t('ui.images.uploadContext')}</span>}
          {[transfer.transferred, transfer.total].filter(Boolean).join(' / ')}
          {transfer.percent != null && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary motion-safe:transition-[width]"
                style={{ width: transfer.percent + '%' }}
              />
            </div>
          )}
        </div>
      )}
      {log && <Output text={log} />}
      {!log && !pull && !transfer && task.state === 'running' && (
        <p className="text-xs text-muted-foreground">{t('ui.common.preparing')}</p>
      )}
      {task.state === 'failed' && (
        <div
          role="alert"
          className="max-h-36 overflow-auto rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-destructive select-text"
        >
          {[getErrorMessage(error), getErrorDescription(error)].filter(Boolean).join('\n')}
        </div>
      )}
    </div>
  )
}

interface Props {
  tasks: ImageTask[]
  selected: string
  select: (id: string) => void
  close: () => void
  clear: () => void
  retry: (request: ImageOperation) => void
}
export function ImageTaskDialog({ tasks, selected, select, close, clear, retry }: Props) {
  const { t } = useTranslation()
  const task = tasks.find((item) => item.id === selected)
  return (
    <StandardDialog
      open
      onOpenChange={close}
      icon={ListTodo}
      title={t('ui.images.tasks')}
      widthClassName="w-[min(600px,94vw)]"
      headerActions={
        !task && tasks.some((item) => !isActive(item)) ? (
          <Button size="sm" variant="ghost" onClick={clear}>
            {t('ui.images.clearFinished')}
          </Button>
        ) : null
      }
      footer={
        task && (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => select('')}>
              <ArrowLeft />
              {t('ui.images.allTasks')}
            </Button>
            <div className="flex-1" />
            {isActive(task) && (
              <Button variant="outline" disabled={task.state === 'cancelling'} onClick={task.cancel}>
                {t('ui.common.cancel')}
              </Button>
            )}
            {(task.state === 'failed' || task.state === 'cancelled') && (
              <Button variant="outline" onClick={() => retry(task.request)}>
                <RotateCw />
                {t('ui.common.retry')}
              </Button>
            )}
            <Button onClick={close}>{isActive(task) ? t('ui.images.background') : t('ui.common.close')}</Button>
          </div>
        )
      }
    >
      {task ? (
        <Detail key={task.id} task={task} />
      ) : (
        <div className="-mx-1 -my-2 divide-y">
          {tasks.map((item) => (
            <button
              key={item.id}
              className="flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-3 text-left text-sm hover:bg-muted/60"
              onClick={() => select(item.id)}
            >
              <span className="shrink-0 text-xs text-muted-foreground">{t(titles[item.request.kind])}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={label(item.request)}>
                {label(item.request)}
              </span>
              <TaskState task={item} />
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
    </StandardDialog>
  )
}
