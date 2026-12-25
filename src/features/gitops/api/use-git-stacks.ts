import { trackTask } from '@/features/tasks/model/tasks'
import { useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { toast } from '@/shared/components/toast'
import { commands } from '@/types/app-bindings'

type SyncRequest = { stackId: string; force?: boolean; target?: string; rollbackSha?: string; pauseAutoSync?: boolean }

export function useGitStacks(envId: string, enabled = true) {
  return useQuery({
    queryKey: qk.gitBindings(envId),
    queryFn: () => commands.listGitStackBindings(envId),
    enabled: !!envId && enabled,
    staleTime: 0,
    refetchInterval: 15000,
  })
}

export function useGitStackSync(envId: string) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const mutationKey = qk.gitBindings(envId)
  const pending = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: (mutation) => (mutation.state.variables as { stackId: string }).stackId,
  })
  const sync = useInvalidatingMutation({
    mutationKey,
    mutationFn: ({ stackId, force = false, target, rollbackSha, pauseAutoSync }: SyncRequest) =>
      trackTask(
        envId,
        {
          kind: 'git',
          force,
          title: rollbackSha ? 'ui.gitops.rollback' : force ? 'ui.gitops.force' : 'ui.gitops.sync',
          name: target ?? stackId,
        },
        async (update) => {
          const result = rollbackSha
            ? await commands.rollbackGitStack(envId, stackId, rollbackSha, pauseAutoSync ?? null)
            : await commands.syncGitStack(envId, stackId, force)
          update({ result })
          return result
        }
      ),
    onSuccess: (result, { target }) => {
      toast.success(t(result.deployed ? 'ui.gitops.deployed' : 'ui.gitops.unchanged'), { description: target })
    },
    // A failed deployment also persists the new sync status and may have changed containers.
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.stacks(envId) }),
        qc.invalidateQueries({ queryKey: qk.containers(envId) }),
      ])
    },
  })
  return {
    busy: pending.length > 0 || sync.isPending,
    run: sync.mutate,
    pendingId: sync.isPending ? sync.variables.stackId : pending[0],
  }
}
