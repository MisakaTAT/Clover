import { useMemo, useState } from 'react'
import { isActive } from '@/features/tasks/model/tasks'
import { startImageTask, useImageTasks } from '@/features/images/model/image-tasks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { commands, type ImageOperation } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { imagesOptions } from '@/features/images/api/use-images'
import { imageUpdateKey, indexUpdates, localImageIds } from '@/features/images/lib/image-updates'

export function useLocalImageIds(envId: string) {
  return useQuery({ ...imagesOptions(envId), select: localImageIds })
}

export function useImageUpdates(envId: string, localIds: ReadonlyMap<string, string> | undefined) {
  const { data } = useQuery({
    queryKey: qk.imageUpdates(envId),
    queryFn: () => commands.getCachedImageUpdates(envId),
  })
  return useMemo(() => (data && localIds ? indexUpdates(data, localIds) : undefined), [data, localIds])
}

export function hasUpdate(index: ReturnType<typeof useImageUpdates>, image: string) {
  return index?.get(imageUpdateKey(image))?.status === 'update_available'
}

export function useImageCheck(envId: string) {
  const client = useQueryClient()
  const tasks = useImageTasks(envId)
  const [selected, select] = useState('')
  const checking = tasks.some((task) => task.request.kind === 'check' && isActive(task))
  function check(images: string[]) {
    if (!images.length || checking) return
    select(startImageTask(client, envId, { kind: 'check', images }))
  }
  function retry(request: ImageOperation) {
    if (request.kind === 'check') check(request.images)
  }
  return { checking, check, retry, task: tasks.find((task) => task.id === selected), close: () => select('') }
}
