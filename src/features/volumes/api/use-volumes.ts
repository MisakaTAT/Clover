import { queryOptions, useQuery } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { commands } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function volumesOptions(envId: string) {
  return queryOptions({
    queryKey: qk.volumes(envId),
    queryFn: () => commands.listVolumes(envId),
  })
}

export function useVolumes(envId: string) {
  return useQuery(volumesOptions(envId))
}

export function useRemoveVolume(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (name: string) => commands.removeVolume(envId, name),
    invalidate: [qk.volumes(envId)],
  })
}

interface CreateVolumeVars {
  name: string
  driver: string | null
  driverOpts: Record<string, string> | null
}

export function useCreateVolume(envId: string) {
  return useInvalidatingMutation({
    mutationFn: (vars: CreateVolumeVars) => commands.createVolume(envId, vars.name, vars.driver, vars.driverOpts),
    invalidate: [qk.volumes(envId)],
  })
}

export function usePruneUnusedVolumes(envId: string) {
  return useInvalidatingMutation({
    mutationFn: () => commands.pruneUnusedVolumes(envId),
    invalidate: [qk.volumes(envId)],
    onSuccess: (result) => {
      toast.success(i18n.t('ui.volumes.pruned'), {
        description: i18n.t('ui.volumes.prunedDesc', { count: String(result.deleted_count), size: result.reclaimed }),
      })
    },
  })
}
