import { useMemo } from 'react'
import { beginTask, getTasks, isActive, useTasks, type Task, type TaskInfo } from '@/features/tasks/model/tasks'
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
import { getErrorCode, toastAppError, translateErrorCode } from '@/shared/lib/errors'
import { batchState, batchToast } from '@/shared/lib/batch-state'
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
  const tasks = useTasks()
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

  const progress = progressStore()
  let streamId: string | undefined
  const task = beginTask({ envId, kind: 'image', key, request, progress, cancel })
  const attached = () => getTasks().some((item) => item.id === task.id)

  function stop(id: string) {
    void commands.cancelImageTask(id).catch((error) => {
      if (task.state !== 'cancelling' || !attached()) return
      task.update({ state: 'running' })
      toastAppError(error)
    })
  }
  function cancel() {
    if (task.state !== 'running') return
    task.update({ state: 'cancelling' })
    if (streamId) stop(streamId)
  }

  function finish(error: unknown = null) {
    if (!attached()) return
    if (error !== null && getErrorCode(error) === 'image.task_cancelled') {
      task.update({ state: 'cancelled' })
      return
    }
    const { results } = progress.read()
    if (request.kind === 'check' && results) {
      // Older streams also send the first row error in the final frame.
      const { total, failed, skipped } = checkCounts(results, request.images.length)
      const succeeded = total - skipped - failed
      const state = batchState(succeeded, failed, skipped)
      if (failed || (!error && state === 'skipped')) {
        task.update({ state, error })
        const notify = batchToast(succeeded, failed, skipped)
        if (state === 'skipped') {
          notify(i18n.t('ui.tasks.checkImages'), { description: i18n.t('ui.tasks.skipped', { total: skipped }) })
          return
        }
        const first = results.find((row) => row.status === 'error')
        notify(i18n.t(state === 'partial' ? 'ui.tasks.checkPartial' : 'ui.images.checkFailed'), {
          description: first?.error_detail
            ? translateErrorCode(first.error_detail)
            : first?.error && translateErrorCode(first.error),
        })
        return
      }
    }
    if (error !== null) {
      task.update({ state: 'failed', error })
      toastAppError(error)
      return
    }
    task.update({ state: 'completed' })
    toast.success(successMessage(request))
  }

  void streamImageTask(envId, request, {
    onChecking: (checked) => progress.update({ checked }),
    onChecked: (results) => progress.update({ results }),
    onTransfer: (transfer) => progress.update({ transfer }),
    onStreamId(value) {
      streamId = value
      if (task.state === 'cancelling') stop(value)
    },
    onProgress: (value) => progress.update({ pull: toImagePullViewModel(value) }),
    onOutput: (text) => progress.update({ log: ((progress.read().log ?? '') + text).slice(-MAX_LOG_CHARS) }),
  })
    .then(() => finish(), finish)
    .finally(() => {
      progress.flush()
      if (!attached() || request.kind === 'export') return
      if (request.kind === 'check' && !progress.read().results) return
      void client.invalidateQueries({ queryKey: request.kind === 'check' ? qk.imageUpdates(envId) : qk.images(envId) })
    })
  return task.id
}
