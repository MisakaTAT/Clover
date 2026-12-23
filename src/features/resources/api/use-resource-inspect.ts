import { useQuery } from '@tanstack/react-query'
import { commands, type NetworkDetail } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'

export type InspectKind = 'image' | 'network' | 'volume'

export function useResourceInspect(envId: string, kind: InspectKind, targetId: string, enabled = true) {
  return useQuery<string | NetworkDetail, Error, string>({
    queryKey:
      kind === 'image'
        ? qk.imageInspect(envId, targetId)
        : kind === 'network'
          ? qk.networkDetail(envId, targetId)
          : qk.volumeInspect(envId, targetId),
    queryFn: () => {
      switch (kind) {
        case 'image':
          return commands.inspectImage(envId, targetId)
        case 'network':
          return commands.getNetworkDetail(envId, targetId)
        case 'volume':
          return commands.inspectVolume(envId, targetId)
      }
    },
    select: (data) => (typeof data === 'string' ? data : data.raw_inspect_json),
    enabled: enabled && Boolean(envId) && Boolean(targetId),
  })
}
