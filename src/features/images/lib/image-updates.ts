import type { Container, Image, ImageUpdateCheckResult, ImageUpdateStatus } from '@/types/app-bindings'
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
  up_to_date: { tone: 'info', label: 'ui.images.current' },
  update_available: { tone: 'success', label: 'ui.images.available' },
  unknown: { tone: 'muted', label: 'ui.images.unknown' },
  error: { tone: 'danger', label: 'ui.images.checkFailed' },
} as const satisfies Record<ImageUpdateStatus, { tone: string; label: string }>

export function localImageIds(images: Image[]) {
  const ids = new Map<string, string>()
  for (const { repository, tag, id } of images) {
    if (id && tag !== '<none>') ids.set(imageUpdateKey(repository + ':' + tag), id)
  }
  return ids
}

export function pendingImage(container: Pick<Container, 'image' | 'image_id'>, ids?: Map<string, string>) {
  const { image, image_id } = container
  if (!image_id || image.includes('@') || image.startsWith('sha256:')) return
  const local = ids?.get(imageUpdateKey(image))
  if (local && local.replace(/^sha256:/, '') !== image_id.replace(/^sha256:/, '')) return local
}

export const deploymentBadges = {
  ...updateBadges,
  pending: { tone: 'warning', label: 'ui.images.pending' },
} as const
