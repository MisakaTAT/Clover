import i18n from '@/app/i18n'
import { isActive, type Task, type OperationTask } from '@/features/tasks/model/tasks'
import {
  checkCounts,
  exportPath,
  hasImageDetail,
  imageProgress,
  titles,
} from '@/features/images/model/image-task-labels'
import type { ImageTask, ImageProgress } from '@/features/images/model/image-tasks'
import { formatBytes } from '@/shared/lib/format'

export interface TaskPresentation {
  title: string
  subtitle: string
  detail: boolean
  hint?: string
  status?: string
  percent?: number | null
  destination?: string
}

function join(...parts: (string | undefined)[]) {
  return parts.filter(Boolean).join(' · ')
}

export function taskAction(task: Task) {
  return i18n.t(task.kind === 'image' ? titles[task.request.kind] : task.title)
}

export function operationPresentation(task: OperationTask, environment: string): TaskPresentation {
  const action = taskAction(task)
  const active = isActive(task)
  const base = {
    title: task.name || action,
    subtitle: join(environment, task.name ? action : undefined),
    detail: task.error != null,
  }
  switch (task.kind) {
    case 'templates': {
      const sync = task.sync
      return {
        ...base,
        subtitle: sync?.total_objects
          ? i18n.t('ui.appStore.objectCount', { received: sync.received_objects, total: sync.total_objects })
          : active
            ? i18n.t('ui.appStore.waitingRemote')
            : '',
        percent: sync?.percent,
      }
    }
    case 'git':
      return {
        ...base,
        subtitle: join(environment, i18n.t('ui.nav.gitops'), task.force ? action : undefined, task.result?.current_commit.slice(0, 8)),
        status:
          task.state === 'completed' && task.result
            ? i18n.t(task.result.deployed ? 'ui.gitops.deployed' : 'ui.gitops.unchanged')
            : undefined,
      }
    case 'transfer': {
      const { bytes, total } = task
      const size = bytes != null ? formatBytes(bytes) + (active && total ? ' / ' + formatBytes(total) : '') : undefined
      return {
        ...base,
        subtitle: join(environment, action, size),
        hint: join(task.target, task.path),
        percent: bytes != null && total ? (bytes / total) * 100 : undefined,
        destination: task.state === 'completed' ? task.destination : undefined,
      }
    }
    case 'cleanup': {
      if (task.state === 'cancelled')
        return { ...base, subtitle: join(environment, i18n.t('ui.dashboard.previewChanged')) }
      if (!task.steps?.length) return base
      const finished = task.steps.filter((step) => step.status === 'success' || step.status === 'failed')
      const removed = finished.reduce((n, step) => n + (step.status === 'success' ? step.result.deleted_count : 0), 0)
      return {
        ...base,
        detail: true,
        percent: (finished.length / task.steps.length) * 100,
        status: active ? finished.length + ' / ' + task.steps.length : undefined,
        subtitle: join(
          environment,
          !active && task.state !== 'failed' ? i18n.t('ui.tasks.removed', { total: removed }) : undefined
        ),
      }
    }
    case 'report':
      return { ...base, detail: base.detail || (task.state === 'completed' && !!task.reportId && !!task.envId) }
    case 'stack':
      return { ...base, detail: active || !!task.output || task.state === 'failed' }
  }
}

export function imagePresentation(task: ImageTask, progress: ImageProgress, environment: string): TaskPresentation {
  const { request } = task
  const { results, transfer } = progress
  const action = taskAction(task)
  const { label, percent } = imageProgress(request, progress)
  const base = { detail: hasImageDetail(task, progress), percent, status: task.state === 'running' ? label : undefined }
  if (request.kind === 'check') {
    const counts = results && checkCounts(results, request.images.length)
    const summary =
      counts &&
      join(
        counts.updates ? i18n.t('ui.tasks.updates', { total: counts.updates }) : undefined,
        counts.failed ? i18n.t('ui.tasks.failures', { total: counts.failed }) : undefined,
        counts.skipped ? i18n.t('ui.tasks.skipped', { total: counts.skipped }) : undefined
      )
    return {
      ...base,
      title: action,
      subtitle: join(environment, summary),
      status: counts && !summary && task.state === 'completed' ? i18n.t('ui.images.current') : base.status,
    }
  }
  const hint = request.kind === 'import' ? request.path : request.kind === 'export' ? exportPath(request) : undefined
  return {
    ...base,
    title: request.kind === 'import' ? request.path.split(/[\\/]/).pop() || request.path : request.image,
    subtitle: join(environment, action, transfer?.transferred),
    hint,
    destination: task.state === 'completed' && request.kind === 'export' ? hint : undefined,
  }
}
