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

export function indexUpdates(results: ImageUpdateCheckResult[], localIds: ReadonlyMap<string, string>) {
  const index = new Map<string, ImageUpdateCheckResult>()
  for (const result of results) {
    const key = imageUpdateKey(result.image)
    const current = localIds.get(key)
    // Old cache records have no image ID. Only a fresh check can tie them to a tag.
    if (
      current &&
      result.local_image_id &&
      current.replace(/^sha256:/, '') === result.local_image_id.replace(/^sha256:/, '')
    ) {
      index.set(key, result)
    }
  }
  return index
}

export const updateBadges = {
  up_to_date: {
    tone: 'info',
    label: 'ui.images.current',
    badgeClass: 'border-info/20 bg-info/[0.06] text-info-foreground',
    textClass: 'text-info-foreground',
  },
  update_available: {
    tone: 'success',
    label: 'ui.images.available',
    badgeClass: 'border-success/20 bg-success/[0.07] text-success-foreground',
    textClass: 'text-success-foreground',
  },
  unknown: {
    tone: 'muted',
    label: 'ui.images.unknown',
    badgeClass: 'border-border/60 bg-muted/35 text-muted-foreground/80',
    textClass: 'text-muted-foreground/80',
  },
  error: {
    tone: 'danger',
    label: 'ui.images.checkFailed',
    badgeClass: 'border-destructive/20 bg-destructive/[0.07] text-destructive',
    textClass: 'text-destructive',
  },
} as const satisfies Record<ImageUpdateStatus, { tone: string; label: string; badgeClass: string; textClass: string }>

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
  pending: {
    tone: 'pending',
    label: 'ui.images.pending',
    badgeClass: 'border-warning/25 bg-warning/[0.07] text-warning-foreground',
    textClass: 'text-warning-foreground',
  },
} as const
