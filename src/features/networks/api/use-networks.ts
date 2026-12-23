import { queryOptions, useQuery } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands, type NetworkCreate } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function networksOptions(envId: string) {
  return queryOptions({
    queryKey: qk.networks(envId),
    queryFn: () => commands.listNetworks(envId),
  })
}

export function useNetworks(envId: string, enabled = true) {
  return useQuery({
    ...networksOptions(envId),
    enabled: enabled && Boolean(envId),
  })
}

export function useRemoveNetwork(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (networkId: string) => commands.removeNetwork(envId, networkId),
    invalidate: [qk.networks(envId), qk.topology(envId)],
  })
}

export function useCreateNetwork(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (params: NetworkCreate) => commands.createNetwork(envId, params),
    invalidate: [qk.networks(envId), qk.topology(envId)],
  })
}

export function usePruneUnusedNetworks(envId: string) {
  return useInvalidatingMutation({
    mutationFn: () => commands.pruneUnusedNetworks(envId),
    invalidate: [qk.networks(envId), qk.topology(envId)],
    onSuccess: (result) => {
      toast.success(i18n.t('ui.networks.pruned'), {
        description: i18n.t('ui.networks.prunedDesc', { count: String(result.deleted_count) }),
      })
    },
  })
}
