import type { ImageTask, ImageProgress } from '@/features/images/model/image-tasks'
import type { ImageOperation, ImageUpdateCheckResult } from '@/types/app-bindings'
import i18n from '@/app/i18n'
export const titles = {
  check: 'ui.tasks.checkImages',
  pull: 'ui.images.pull',
  push: 'ui.images.push',
  build: 'ui.images.build',
  import: 'ui.images.importTitle',
  export: 'ui.images.exportTitle',
} as const
export function label(request: ImageOperation) {
  if (request.kind === 'check') return i18n.t('ui.images.checkCount', { total: request.images.length })
  return request.kind === 'import' ? request.path : request.image
}

export function checkCounts(results: ImageUpdateCheckResult[], total: number) {
  let updates = 0,
    failed = 0,
    skipped = total - results.length
  for (const result of results) {
    if (result.status === 'update_available') updates++
    if (result.status === 'error') failed++
    if (result.status === 'unknown') skipped++
  }
  return { total, updates, failed, skipped }
}

export function checkSummary(results: ImageUpdateCheckResult[], total: number) {
  return i18n.t('ui.images.checkSummary', checkCounts(results, total))
}

export function exportPath({ directory, file_name }: Extract<ImageOperation, { kind: 'export' }>) {
  const separator = directory.includes('\\') ? '\\' : '/'
  const name = /\.tar$/i.test(file_name) ? file_name : file_name + '.tar'
  return directory.replace(/[\\/]$/, '') + separator + name
}

export function imageProgress(request: ImageOperation, { checked = 0, pull, transfer }: ImageProgress) {
  if (request.kind === 'check') {
    const count = request.images.length
    return { label: checked + ' / ' + count, percent: count ? (checked / count) * 100 : undefined }
  }
  const percent =
    pull?.percent ?? (transfer?.percent === 100 && request.kind !== 'export' ? undefined : transfer?.percent)
  return { percent, label: percent != null ? Math.round(percent) + '%' : undefined }
}

export function hasImageDetail(task: ImageTask, progress: ImageProgress) {
  return (
    (task.request.kind !== 'import' && task.request.kind !== 'export') ||
    !!progress.log ||
    task.state === 'failed' ||
    task.state === 'cancelled'
  )
}
