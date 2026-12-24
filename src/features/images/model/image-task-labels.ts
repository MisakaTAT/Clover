import type { ImageOperation, ImageUpdateCheckResult } from '@/types/app-bindings'
import i18n from '@/app/i18n'
export const titles = {
  check: 'ui.images.check',
  pull: 'ui.images.pull',
  push: 'ui.images.push',
  build: 'ui.images.build',
  import: 'ui.images.importTitle',
  export: 'ui.images.exportTitle',
} as const
export const states = {
  running: 'ui.images.running',
  cancelling: 'ui.images.cancelling',
  cancelled: 'ui.images.cancelled',
  failed: 'ui.images.failed',
  completed: 'ui.images.completed',
} as const

export function label(request: ImageOperation) {
  if (request.kind === 'check') return i18n.t('ui.images.checkCount', { total: request.images.length })
  return request.kind === 'import' ? request.path : request.image
}

export function checkSummary(results: ImageUpdateCheckResult[], total: number) {
  let updates = 0,
    failed = 0,
    skipped = total - results.length
  for (const result of results) {
    if (result.status === 'update_available') updates++
    if (result.status === 'error') failed++
    if (result.status === 'unknown') skipped++
  }
  return i18n.t('ui.images.checkSummary', { total, updates, failed, skipped })
}
