import type { ImageOperation } from '@/types/app-bindings'
export const titles = {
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
  return request.kind === 'import' ? request.path : request.image
}
