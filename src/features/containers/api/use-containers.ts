import { queryOptions, useQuery } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import { clearContainerReadings } from '@/shared/api/recent-metrics'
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

export type ContainerAction = 'start' | 'stop' | 'pause' | 'unpause' | 'restart' | 'remove'

interface ContainerActionVars {
  containerId: string
  action: ContainerAction
  force?: boolean
}

function applyContainerAction(envId: string, { containerId, action, force }: ContainerActionVars) {
  switch (action) {
    case 'start':
      return commands.startContainer(envId, containerId)
    case 'stop':
      return commands.stopContainer(envId, containerId)
    case 'pause':
      return commands.pauseContainer(envId, containerId)
    case 'unpause':
      return commands.unpauseContainer(envId, containerId)
    case 'restart':
      return commands.restartContainer(envId, containerId)
    case 'remove':
      return commands.removeContainer(envId, containerId, Boolean(force))
  }
}

export function useContainerAction(envId: string) {
  return useInvalidatingMutation({
    mutationFn: async (vars: ContainerActionVars, { client }) => {
      const result = await applyContainerAction(envId, vars)
      clearContainerReadings(client, envId, [vars.containerId])
      return result
    },
    invalidate: ({ variables }) =>
      variables.action === 'remove'
        ? [qk.containers(envId), qk.networks(envId), qk.volumes(envId), qk.topology(envId)]
        : [qk.containers(envId), qk.networks(envId), qk.topology(envId)],
  })
}

export function usePruneStoppedContainers(envId: string) {
  return useInvalidatingMutation({
    mutationFn: () => commands.pruneStoppedContainers(envId),
    invalidate: [qk.containers(envId), qk.networks(envId), qk.volumes(envId), qk.topology(envId)],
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
