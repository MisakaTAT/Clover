import { useQuery } from '@tanstack/react-query'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'

export type InspectKind = 'container' | 'image' | 'network' | 'volume'

export function useResourceInspect(envId: string, kind: InspectKind, targetId: string, enabled = true) {
  return useQuery({
    queryKey:
      kind === 'container'
        ? qk.containerInspect(envId, targetId)
        : kind === 'image'
          ? qk.imageInspect(envId, targetId)
          : kind === 'network'
            ? qk.networkInspect(envId, targetId)
            : qk.volumeInspect(envId, targetId),
    queryFn: () => {
      switch (kind) {
        case 'container':
          return commands.inspectContainer(envId, targetId)
        case 'image':
          return commands.inspectImage(envId, targetId)
        case 'network':
          return commands.inspectNetwork(envId, targetId)
        case 'volume':
          return commands.inspectVolume(envId, targetId)
      }
    },
    enabled: enabled && Boolean(envId) && Boolean(targetId),
  })
}
