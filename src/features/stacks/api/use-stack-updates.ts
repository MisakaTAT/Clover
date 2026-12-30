import { useState } from 'react'
import { useImageCheck, useImageUpdates, useLocalImageIds } from '@/features/images/api/use-image-updates'
import type { Container, StackSummary } from '@/types/app-bindings'
import { imageUpdateKey, pendingImage } from '@/features/images/lib/image-updates'

export type Target = { stack: StackSummary; service?: string; container?: string }

export function useStackUpdates(envId: string) {
  const local = useLocalImageIds(envId)
  const results = useImageUpdates(envId, local.data)
  const check = useImageCheck(envId)
  const [target, setTarget] = useState<Target>()
  return { results, local, check, target, setTarget }
}
export type StackUpdates = ReturnType<typeof useStackUpdates>

export function stackImages(containers: Container[], { local, results }: StackUpdates) {
  const images = new Map<string, string>()
  const pending = new Set<string>()
  for (const { image } of containers) {
    if (image && !image.startsWith('sha256:') && !image.includes('@')) images.set(imageUpdateKey(image), image)
  }
  for (const c of containers) {
    if (pendingImage(c, local.data)) pending.add(imageUpdateKey(c.image))
  }
  const statuses = [...images.keys()].map((key) =>
    pending.has(key) ? ('pending' as const) : results?.get(key)?.status
  )
  const available = statuses.filter((s) => s === 'update_available').length
  return {
    images: [...images.values()],
    count: available + pending.size,
    localOnly: pending.size > 0 && !available,
    statuses,
  }
}
