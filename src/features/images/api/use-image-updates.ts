import { useQuery } from '@tanstack/react-query'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { imageUpdateKey, indexUpdates } from '@/features/images/lib/image-updates'

export function useImageUpdates(envId: string) {
  const { data } = useQuery({
    queryKey: qk.imageUpdates(envId),
    queryFn: () => commands.getCachedImageUpdates(envId),
    select: indexUpdates,
    enabled: !!envId,
  })
  return data
}

export function hasUpdate(index: ReturnType<typeof useImageUpdates>, image: string) {
  return index?.get(imageUpdateKey(image))?.status === 'update_available'
}
