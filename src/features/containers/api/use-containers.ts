import { queryOptions, useQuery } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function containersOptions(envId: string) {
  return queryOptions({
    queryKey: qk.containers(envId),
    queryFn: () => commands.listContainers(envId),
  })
}

export function useContainers(envId: string, enabled = true) {
  return useQuery({
    ...containersOptions(envId),
    enabled: enabled && Boolean(envId),
    placeholderData: [],
  })
}

export function useContainerStats(envId: string, containerId: string, enabled = true) {
  return useQuery({
    queryKey: qk.containerStats(envId, containerId),
    queryFn: () => commands.getContainerStats(envId, containerId),
    enabled: enabled && Boolean(envId) && Boolean(containerId),
    refetchInterval: 5000,
  })
}

export type ContainerAction = 'start' | 'stop' | 'restart' | 'remove'

interface ContainerActionVars {
  containerId: string
  action: ContainerAction
  force?: boolean
}

export function useContainerAction(envId: string) {
  return useInvalidatingMutation({
    mutationFn: async ({ containerId, action, force }: ContainerActionVars) => {
      switch (action) {
        case 'start':
          return commands.startContainer(envId, containerId)
        case 'stop':
          return commands.stopContainer(envId, containerId)
        case 'restart':
          return commands.restartContainer(envId, containerId)
        case 'remove':
          return commands.removeContainer(envId, containerId, Boolean(force))
      }
    },
    invalidate: [qk.containers(envId)],
  })
}

export function usePruneStoppedContainers(envId: string) {
  return useInvalidatingMutation({
    mutationFn: () => commands.pruneStoppedContainers(envId),
    invalidate: [qk.containers(envId)],
    onSuccess: (result) => {
      toast.success(i18n.t('ui.containers.pruned'), {
        description: i18n.t('ui.containers.prunedDesc', {
          count: String(result.deleted_count),
          size: result.reclaimed,
        }),
      })
    },
  })
}
