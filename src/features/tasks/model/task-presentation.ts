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
  environment: string
  action?: string
  summary?: string
  failure?: string
  detail: boolean
  hint?: string
  status?: string
  percent?: number | null
  destination?: string
}

export function taskAction(task: Task) {
  return i18n.t(task.kind === 'image' ? titles[task.request.kind] : task.title)
}

export function operationPresentation(task: OperationTask, environment: string): TaskPresentation {
  const action = taskAction(task)
  const active = isActive(task)
  const base = {
    title: task.name || action,
    environment,
    action: task.name ? action : undefined,
    detail: task.error != null,
  }
  switch (task.kind) {
    case 'templates': {
      const sync = task.sync
      return {
        ...base,
        summary: sync?.total_objects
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
        action: task.force ? action : i18n.t('ui.nav.gitops'),
        summary: task.result?.current_commit.slice(0, 8),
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
        summary: size,
        hint: [task.target, task.path].filter(Boolean).join('\n'),
        percent: bytes != null && total ? (bytes / total) * 100 : undefined,
        destination: task.state === 'completed' ? task.destination : undefined,
      }
    }
    case 'cleanup': {
      if (task.state === 'cancelled') return { ...base, action: i18n.t('ui.tasks.cleanupChanged') }
      if (!task.steps?.length) return base
      const finished = task.steps.filter((step) => step.status === 'success' || step.status === 'failed')
      const removed = finished.reduce((n, step) => n + (step.status === 'success' ? step.result.deleted_count : 0), 0)
      return {
        ...base,
        detail: true,
        percent: (finished.length / task.steps.length) * 100,
        status: active ? finished.length + ' / ' + task.steps.length : undefined,
        summary: !active && task.state !== 'failed' ? i18n.t('ui.tasks.removed', { total: removed }) : undefined,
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
  const base = {
    environment,
    detail: hasImageDetail(task, progress),
    percent,
    status: task.state === 'running' ? label : undefined,
  }
  if (request.kind === 'check') {
    const counts = results && checkCounts(results, request.images.length)
    const current = counts && !counts.updates && !counts.failed && !counts.skipped
    return {
      ...base,
      title: action,
      summary: counts?.updates
        ? i18n.t(counts.updates === 1 ? 'ui.tasks.updates_one' : 'ui.tasks.updates_other', { count: counts.updates })
        : counts?.skipped && !counts.failed
          ? i18n.t('ui.tasks.skipped', { total: counts.skipped })
          : undefined,
      failure: counts?.failed ? i18n.t('ui.tasks.failures', { total: counts.failed }) : undefined,
      status: current && task.state === 'completed' ? i18n.t('ui.images.current') : base.status,
    }
  }
  const hint = request.kind === 'import' ? request.path : request.kind === 'export' ? exportPath(request) : undefined
  return {
    ...base,
    title: request.kind === 'import' ? request.path.split(/[\\/]/).pop() || request.path : request.image,
    action,
    summary: transfer?.transferred,
    hint,
    destination: task.state === 'completed' && request.kind === 'export' ? hint : undefined,
  }
}
