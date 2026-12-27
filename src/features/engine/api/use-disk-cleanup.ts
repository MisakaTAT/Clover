import { getTasks, isActive, trackTask, useTask } from '@/features/tasks/model/tasks'
import { batchState } from '@/shared/lib/batch-state'
import { useState } from 'react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { commands, type CleanupResult } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components/toast'
import { getErrorMessage } from '@/shared/lib/errors'
import { useTransfers } from '@/features/files/api/use-transfers'
import { useVolumeCleanup } from '@/features/volumes/api/use-volumes'
import { useImageMutations } from '@/features/images/api/use-images'
import { diskCategories, sameCandidates, type DiskCategory } from '@/features/engine/model/disk-cleanup'

export type CleanupStep = { key: DiskCategory } & (
  | { status: 'pending' | 'running' }
  | { status: 'success'; result: CleanupResult }
  | { status: 'failed'; message: string }
)

// Removing a stopped container first could expose previously referenced images and volumes to pruning.
const order: DiskCategory[] = ['volumes', 'build_cache', 'images', 'containers']

export function useDiskCleanup(envId: string) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const mutationKey = qk.diskCleanup(envId)
  const busy = useIsMutating({ mutationKey }) > 0
  const volumes = useVolumeCleanup(envId)
  const transfers = useTransfers(envId)
  const images = useImageMutations(envId)
  const [taskId, setTaskId] = useState(
    () => getTasks().find((task) => task.kind === 'cleanup' && task.envId === envId && isActive(task))?.id
  )
  const task = useTask('cleanup', envId, taskId)
  const details = useQuery({
    queryKey: qk.dockerDiskDetails(envId),
    enabled: !busy && !task?.steps,
    queryFn: async ({ signal }) => {
      const result = await commands.getDockerDiskDetails(envId)
      if (!signal.aborted) qc.setQueryData(qk.dockerDiskUsage(envId), result.usage)
      return result
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  function blocked(key: DiskCategory) {
    if (key === 'volumes') return volumes.pruning || !!volumes.removing.length || !!transfers.size
    if (key === 'images' || key === 'build_cache') return images.pruning || !!images.removing.length
    return false
  }
  const cleanup = useMutation({
    mutationKey,
    retry: false,
    mutationFn: async (keys: DiskCategory[]) => {
      const preview = details.data
      if (!preview) return
      return trackTask(envId, { kind: 'cleanup', title: 'ui.tasks.cleanup', name: '' }, async (publish, id) => {
        setTaskId(id)
        const latest = await commands.getDockerDiskDetails(envId)
        if (!sameCandidates(preview, latest, keys)) {
          qc.setQueryData(qk.dockerDiskDetails(envId), latest)
          qc.setQueryData(qk.dockerDiskUsage(envId), latest.usage)
          publish({ state: 'cancelled' })
          toast.info(t('ui.dashboard.previewChanged'))
          return
        }
        const selected = order.filter((key) => keys.includes(key))
        let rows: CleanupStep[] = selected.map((key) => ({ key, status: 'pending' }))
        function update(step: CleanupStep) {
          rows = rows.map((row) => (row.key === step.key ? step : row))
          publish({ steps: rows })
        }
        for (const key of selected) {
          const category = diskCategories.find((c) => c.key === key)!
          update({ key, status: 'running' })
          try {
            const result = await commands[category.method](envId)
            update({ key, status: 'success', result })
          } catch (error) {
            update({ key, status: 'failed', message: getErrorMessage(error) })
          }
        }
        const queries: (readonly string[])[] = [qk.dockerDiskUsage(envId), qk.hostDiskUsage(envId), qk.dashboard(envId)]
        if (keys.includes('images') || keys.includes('containers')) queries.push(qk.images(envId))
        if (keys.includes('volumes') || keys.includes('containers')) queries.push(qk.volumes(envId))
        if (keys.includes('containers'))
          queries.push(qk.containers(envId), qk.networks(envId), qk.stacks(envId), qk.externalStacks(envId))
        if (keys.some((key) => key !== 'build_cache')) queries.push(qk.topology(envId))
        for (const queryKey of queries) void qc.invalidateQueries({ queryKey })
        const failed = rows.filter((row) => row.status === 'failed').length
        publish({ state: batchState(rows.length - failed, failed) })
      })
    },
  })
  function run(keys: DiskCategory[]) {
    if (!keys.length || keys.some(blocked) || qc.isMutating({ mutationKey }) || details.isFetching || details.isError)
      return
    cleanup.mutate(keys)
  }
  function refresh() {
    cleanup.reset()
    setTaskId(undefined)
    void details.refetch()
  }
  return { details, task, blocked, run, busy: busy || cleanup.isPending, error: cleanup.error, refresh }
}
