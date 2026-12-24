import { useMemo } from 'react'
import {
  addTask,
  batchState,
  getTasks,
  isActive,
  replaceTask,
  useImageSnapshot,
  type Task,
  type TaskInfo,
} from '@/features/tasks/model/tasks'
import type { QueryClient } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import {
  commands,
  type ImageTransferProgress,
  type ImageOperation,
  type ImageUpdateCheckResult,
} from '@/types/app-bindings'
import { checkCounts } from '@/features/images/model/image-task-labels'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { getErrorCode, getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { streamImageTask } from '@/features/images/lib/image-task-stream'
import { imageUpdateKey } from '@/features/images/lib/image-updates'
import { toImagePullViewModel, type ImagePullViewModel } from '@/features/images/lib/image-pull-view'

const MAX_LOG_CHARS = 65536

export interface ImageProgress {
  checked?: number
  results?: ImageUpdateCheckResult[]
  pull?: ImagePullViewModel
  transfer?: ImageTransferProgress
  log?: string
}

// A layer update should only repaint the task detail and its own table cell.
function progressStore() {
  let snapshot: ImageProgress = {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  function flush() {
    clearTimeout(timer)
    timer = undefined
    listeners.forEach((notify) => notify())
  }
  return {
    read: () => snapshot,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    update(next: ImageProgress) {
      snapshot = { ...snapshot, ...next }
      timer ??= setTimeout(flush, 80)
    },
    flush,
  }
}

export interface ImageTask extends TaskInfo {
  kind: 'image'
  envId: string
  request: ImageOperation
  key: string
  progress: ReturnType<typeof progressStore>
  cancel: () => void
}

function forEnvironment(tasks: Task[], envId: string) {
  return tasks.filter((task): task is ImageTask => task.kind === 'image' && task.envId === envId)
}
export function imageTasks(envId: string) {
  return forEnvironment(getTasks(), envId)
}
export function useImageTasks(envId: string) {
  const tasks = useImageSnapshot()
  return useMemo(() => forEnvironment(tasks, envId), [tasks, envId])
}

function successMessage(request: ImageOperation) {
  switch (request.kind) {
    case 'check':
      return i18n.t('ui.tasks.checkDone')
    case 'import':
      return i18n.t('ui.images.imported')
    case 'export':
      return i18n.t('ui.images.exported')
    case 'pull':
      return i18n.t('ui.images.pulled', { image: request.image })
    case 'push':
      return i18n.t('ui.images.pushed', { image: request.image })
    case 'build':
      return i18n.t('ui.images.built', { image: request.image })
  }
}

export function startImageTask(client: QueryClient, envId: string, request: ImageOperation) {
  const key =
    request.kind === 'check'
      ? 'check:'
      : request.kind === 'import'
        ? 'file:' + request.path
        : imageUpdateKey(request.image)
  const existing = imageTasks(envId).find((task) => isActive(task) && task.key === key)
  if (existing) return existing.id

  const id = crypto.randomUUID()
  const progress = progressStore()
  let streamId: string | undefined
  let state: ImageTask['state'] = 'running'
  const task: ImageTask = { kind: 'image', envId, id, key, request, progress, state, cancel }
  addTask(task)

  const attached = () => getTasks().some((item) => item.id === id)
  function transition(next: ImageTask['state'], error?: unknown) {
    state = next
    replaceTask({ ...task, state, error })
  }

  function stop(id: string) {
    void commands.cancelImageTask(id).catch((error) => {
      if (state !== 'cancelling' || !attached()) return
      transition('running')
      toastAppError(error)
    })
  }
  function cancel() {
    if (state !== 'running') return
    transition('cancelling')
    if (streamId) stop(streamId)
  }

  void streamImageTask(envId, request, {
    onChecking: (checked) => progress.update({ checked }),
    onChecked: (results) => progress.update({ results }),
    onTransfer: (transfer) => progress.update({ transfer }),
    onStreamId(value) {
      streamId = value
      if (state === 'cancelling') stop(value)
    },
    onProgress: (value) => progress.update({ pull: toImagePullViewModel(value) }),
    onOutput: (text) => progress.update({ log: ((progress.read().log ?? '') + text).slice(-MAX_LOG_CHARS) }),
  })
    .then(
      () => {
        if (!attached()) return
        transition('completed')
        toast.success(successMessage(request))
      },
      (error) => {
        if (!attached()) return
        if (getErrorCode(error) === 'image.task_cancelled') transition('cancelled')
        else {
          const { results } = progress.read()
          if (request.kind === 'check' && results?.length) {
            const { failed, skipped, total } = checkCounts(results, request.images.length)
            const outcome = failed ? batchState(total - skipped - failed, failed) : 'failed'
            transition(outcome, error)
            const partial = outcome === 'partial'
            const notify = partial ? toast.warning : toast.error
            notify(i18n.t(partial ? 'ui.tasks.checkPartial' : 'ui.images.checkFailed'), {
              description: results.find((row) => row.error)?.error_detail ?? getErrorMessage(error),
            })
          } else {
            transition('failed', error)
            toastAppError(error)
          }
        }
      }
    )
    .finally(() => {
      progress.flush()
      if (!attached() || request.kind === 'export') return
      if (request.kind === 'check' && !progress.read().results) return
      void client.invalidateQueries({ queryKey: request.kind === 'check' ? qk.imageUpdates(envId) : qk.images(envId) })
    })
  return id
}
