import { useIsMutating, useMutationState, queryOptions, useQuery } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function imagesOptions(envId: string) {
  return queryOptions({
    queryKey: qk.images(envId),
    queryFn: () => commands.listImages(envId),
  })
}

export function useImages(envId: string, enabled = true) {
  return useQuery({
    ...imagesOptions(envId),
    enabled: enabled && Boolean(envId),
  })
}

export function useImageHistory(envId: string, imageId: string, enabled = true) {
  return useQuery({
    queryKey: qk.imageHistory(envId, imageId),
    queryFn: () => commands.getImageHistory(envId, imageId),
    enabled: enabled && Boolean(envId) && Boolean(imageId),
  })
}

interface RemoveImageVars {
  imageId: string
  force: boolean
}

export function useImageMutations(envId: string) {
  const removing = useMutationState({
    filters: { mutationKey: [...qk.images(envId), 'remove'], status: 'pending' },
    select: ({ state }) => (state.variables as RemoveImageVars).imageId,
  })
  const pruning = useIsMutating({ mutationKey: [...qk.images(envId), 'prune'] }) > 0
  return { removing, pruning }
}

export function useRemoveImage(envId: string) {
  return useInvalidatingMutation({
    mutationKey: [...qk.images(envId), 'remove'],
    mutationFn: ({ imageId, force }: RemoveImageVars) => commands.removeImage(envId, imageId, force),
    invalidate: [qk.images(envId)],
  })
}

export const imagePruneOptions = [
  {
    method: 'pruneDanglingImages',
    title: 'ui.images.pruneDanglingTitle',
    description: 'ui.images.pruneDanglingDesc',
    success: 'ui.images.prunedDangling',
  },
  {
    method: 'pruneUnusedImages',
    title: 'ui.images.pruneUnusedTitle',
    description: 'ui.images.pruneUnusedDesc',
    success: 'ui.images.prunedUnused',
  },
  {
    method: 'pruneBuilderCache',
    title: 'ui.images.pruneCacheTitle',
    description: 'ui.images.pruneCacheDesc',
    success: 'ui.images.prunedCache',
  },
] as const

export type ImagePruneOption = (typeof imagePruneOptions)[number]

export function usePruneImages(envId: string) {
  return useInvalidatingMutation({
    mutationKey: [...qk.images(envId), 'prune'],
    mutationFn: ({ method }: ImagePruneOption) => commands[method](envId),
    invalidate: [qk.images(envId)],
    onSuccess: (result, option) => {
      toast.success(i18n.t(option.success), {
        description: i18n.t('ui.images.pruned', { count: String(result.deleted_count), size: result.reclaimed }),
      })
    },
  })
}
