import type { ImageUpdateCheckResult, ImageUpdateStatus } from '@/types/app-bindings'
import { normalizeImageReference, normalizeRegistryHost } from '@/shared/lib/docker-image-ref'

export function imageUpdateKey(image: string) {
  const normalized = normalizeImageReference(image)
  const slash = normalized.indexOf('/')
  const ref =
    slash > 0 && normalizeRegistryHost(normalized.slice(0, slash)) === 'docker.io'
      ? normalized.slice(slash + 1)
      : normalized
  return ref.startsWith('library/') ? ref.slice('library/'.length) : ref
}

export function indexUpdates(results: ImageUpdateCheckResult[]) {
  return new Map(results.map((result) => [imageUpdateKey(result.image), result]))
}

export const updateBadges = {
  up_to_date: { tone: 'success', label: 'ui.images.current' },
  update_available: { tone: 'warning', label: 'ui.images.available' },
  unknown: { tone: 'muted', label: 'ui.images.unknown' },
  error: { tone: 'danger', label: 'ui.images.checkFailed' },
} as const satisfies Record<ImageUpdateStatus, { tone: string; label: string }>
