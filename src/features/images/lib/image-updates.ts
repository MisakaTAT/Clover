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
    badgeClass:
      'border-sky-500/15 bg-sky-500/[0.05] text-sky-600/85 dark:border-sky-400/15 dark:bg-sky-400/[0.07] dark:text-sky-300/85',
    textClass: 'text-sky-600/85 dark:text-sky-300/85',
  },
  update_available: {
    tone: 'success',
    label: 'ui.images.available',
    badgeClass:
      'border-emerald-500/15 bg-emerald-500/[0.06] text-emerald-600 dark:border-emerald-400/15 dark:bg-emerald-400/[0.08] dark:text-emerald-300',
    textClass: 'text-emerald-600 dark:text-emerald-300',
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
    badgeClass:
      'border-rose-500/15 bg-rose-500/[0.06] text-rose-600 dark:border-rose-400/15 dark:bg-rose-400/[0.08] dark:text-rose-300',
    textClass: 'text-rose-600 dark:text-rose-300',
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
    badgeClass:
      'border-amber-500/15 bg-amber-500/[0.06] text-amber-600 dark:border-amber-400/15 dark:bg-amber-400/[0.08] dark:text-amber-300',
    textClass: 'text-amber-600 dark:text-amber-300',
  },
} as const
