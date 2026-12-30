import { queryOptions, useQuery, useMutationState, useIsMutating } from '@tanstack/react-query'
import i18n from '@/app/i18n'
import { getErrorMessage } from '@/shared/lib/errors'
import { commands, type VolumeCleanupResult, type VolumeTarget } from '@/types/app-bindings'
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

const pruneKey = (envId: string) => [...qk.volumes(envId), 'prune'] as const
const removeKey = (envId: string) => [...qk.volumes(envId), 'remove'] as const

export function useVolumeCleanup(envId: string) {
  const pruning = useIsMutating({ mutationKey: pruneKey(envId) }) > 0
  const removing = useMutationState({
    filters: { mutationKey: removeKey(envId), status: 'pending' },
    select: (m) => (m.state.variables as VolumeTarget).name,
  })
  const batch = useIsMutating({
    mutationKey: qk.diskCleanup(envId),
    predicate: ({ state }) => (state.variables as { keys: string[] } | undefined)?.keys.includes('volumes') ?? false,
  })
  return { pruning: pruning || batch > 0, removing }
}

export function useRemoveVolume(envId: string) {
  return useInvalidatingMutation({
    mutationKey: removeKey(envId),
    mutationFn: (target: VolumeTarget) => commands.removeVolume(envId, target),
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
    mutationKey: pruneKey(envId),
    mutationFn: (targets: VolumeTarget[]) => commands.pruneUnusedVolumes(envId, targets),
    invalidate: [qk.volumes(envId), qk.dashboard(envId), qk.dockerDiskUsage(envId), qk.hostDiskUsage(envId)],
    onSuccess: (result) => {
      const notify = result.failures.length ? toast.error : result.skipped.length ? toast.warning : toast.success
      notify(i18n.t('ui.volumes.pruneTitle'), { description: volumeCleanupMessage(result) })
    },
  })
}

export function volumeCleanupMessage(result: VolumeCleanupResult) {
  const lines: string[] = [i18n.t('ui.volumes.prunedDesc', { count: String(result.deleted_count) })]
  if (result.skipped.length) lines.push(i18n.t('ui.volumes.skipped', { names: result.skipped.join(', ') }))
  for (const { name, error } of result.failures) lines.push(name + ' · ' + getErrorMessage(error))
  return lines.join('\n')
}
