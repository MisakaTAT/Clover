import { useSyncExternalStore } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import {
  commands,
  type ImageTransferProgress,
  type ImageOperation,
  type ImageUpdateCheckResult,
} from '@/types/app-bindings'
import { checkSummary } from '@/features/images/model/image-task-labels'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { getErrorCode, getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { streamImageTask } from '@/features/images/lib/image-task-stream'
import { imageUpdateKey } from '@/features/images/lib/image-updates'
import { toImagePullViewModel, type ImagePullViewModel } from '@/features/images/lib/image-pull-view'

const MAX_FINISHED_TASKS = 20
const MAX_LOG_CHARS = 65536

interface Progress {
  checked?: number
  results?: ImageUpdateCheckResult[]
  pull?: ImagePullViewModel
  transfer?: ImageTransferProgress
  log?: string
}

// A layer update should only repaint the task detail and its own table cell.
function progressStore() {
  let snapshot: Progress = {}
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
    update(next: Progress) {
      snapshot = { ...snapshot, ...next }
      timer ??= setTimeout(flush, 80)
    },
    flush,
  }
}

export interface ImageTask {
  id: string
  request: ImageOperation
  key: string
  state: 'running' | 'cancelling' | 'cancelled' | 'failed' | 'completed'
  progress: ReturnType<typeof progressStore>
  cancel: () => void
  error?: unknown
}

export function isActive(task: ImageTask) {
  return task.state === 'running' || task.state === 'cancelling'
}

const empty: ImageTask[] = []
const environments = new Map<string, ImageTask[]>()
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function imageTasks(envId: string) {
  return environments.get(envId) ?? empty
}
export function useImageTasks(envId: string) {
  return useSyncExternalStore(subscribe, () => imageTasks(envId))
}
function publish(envId: string, tasks: ImageTask[]) {
  if (tasks.length) environments.set(envId, tasks)
  else environments.delete(envId)
  listeners.forEach((notify) => notify())
}
export function discardImageTasks(envId: string) {
  const tasks = imageTasks(envId)
  if (!tasks.length) return
  publish(envId, [])
  for (const task of tasks) if (isActive(task)) task.cancel()
}
export function clearFinished(envId: string) {
  publish(envId, imageTasks(envId).filter(isActive))
}

function successMessage(request: ImageOperation, progress: Progress) {
  switch (request.kind) {
    case 'check':
      return checkSummary(progress.results ?? [], request.images.length)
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
  const task: ImageTask = { id, key, request, progress, state, cancel }
  publish(envId, [task, ...imageTasks(envId)])

  const attached = () => imageTasks(envId).some((item) => item.id === id)
  function transition(next: ImageTask['state'], error?: unknown) {
    state = next
    if (!attached()) return
    const updated = { ...task, state, error }
    const remaining = imageTasks(envId).filter((item) => item.id !== id)
    const active = remaining.filter(isActive)
    const recent = remaining.filter((item) => !isActive(item))
    publish(
      envId,
      isActive(updated) ? [updated, ...remaining] : [...active, updated, ...recent.slice(0, MAX_FINISHED_TASKS - 1)]
    )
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
        toast.success(successMessage(request, progress.read()))
      },
      (error) => {
        if (!attached()) return
        if (getErrorCode(error) === 'image.task_cancelled') transition('cancelled')
        else {
          transition('failed', error)
          const { results } = progress.read()
          if (request.kind === 'check' && results)
            toast.error(checkSummary(results, request.images.length), { description: getErrorMessage(error) })
          else toastAppError(error)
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
