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

function notifyCleanupSuccess(
  title: string,
  result: {
    deleted_count: number
    reclaimed: string
  }
) {
  toast.success(title, {
    description: i18n.t('ui.images.pruned', { count: String(result.deleted_count), size: result.reclaimed }),
  })
}

export function useImageMutations(envId: string) {
  const removing = useMutationState({
    filters: { mutationKey: [...qk.images(envId), 'remove'], status: 'pending' },
    select: ({ state }) => (state.variables as RemoveImageVars).imageId,
  })
  const pruning = useIsMutating({ mutationKey: [...qk.images(envId), 'prune'] }) > 0
  const checking = useIsMutating({ mutationKey: [...qk.images(envId), 'check'] }) > 0
  return { removing, pruning, checking }
}

export function useRemoveImage(envId: string) {
  return useInvalidatingMutation({
    mutationKey: [...qk.images(envId), 'remove'],
    mutationFn: ({ imageId, force }: RemoveImageVars) => commands.removeImage(envId, imageId, force),
    invalidate: [qk.images(envId)],
  })
}

export function usePruneDanglingImages(envId: string) {
  return useInvalidatingMutation({
    mutationKey: [...qk.images(envId), 'prune'],
    mutationFn: () => commands.pruneDanglingImages(envId),
    invalidate: [qk.images(envId)],
    onSuccess: (result) => {
      notifyCleanupSuccess(i18n.t('ui.images.prunedDangling'), result)
    },
  })
}

export function usePruneUnusedImages(envId: string) {
  return useInvalidatingMutation({
    mutationKey: [...qk.images(envId), 'prune'],
    mutationFn: () => commands.pruneUnusedImages(envId),
    invalidate: [qk.images(envId)],
    onSuccess: (result) => {
      notifyCleanupSuccess(i18n.t('ui.images.prunedUnused'), result)
    },
  })
}

export function usePruneBuilderCache(envId: string) {
  return useInvalidatingMutation({
    mutationKey: [...qk.images(envId), 'prune'],
    mutationFn: () => commands.pruneBuilderCache(envId),
    invalidate: [qk.images(envId)],
    onSuccess: (result) => {
      notifyCleanupSuccess(i18n.t('ui.images.prunedCache'), result)
    },
  })
}
