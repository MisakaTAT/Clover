import { batchState, trackTask, useTask } from '@/features/tasks/model/tasks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { events, commands, type AppstoreSyncProgress, type AppstoreSettings } from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import i18n from '@/app/i18n'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function useAppStoreSync() {
  const task = useTask('templates', null)
  const sync = useInvalidatingMutation({
    mutationFn: () =>
      trackTask(null, { kind: 'templates', title: 'ui.tasks.syncTemplates', name: '' }, async (update) => {
        const sources = new Map<string, AppstoreSyncProgress>()
        const unlisten = await events.appstoreSyncProgress.listen(({ payload }) => {
          sources.set(payload.source_id, payload)
          update({ sync: Array.from(sources.values()) })
        })
        try {
          const result = await commands.syncAppstore()
          for (const source of result) sources.set(source.source_id, source)
          const failures = result.filter((s) => s.phase === 'failed')
          update({
            state: batchState(result.length - failures.length, failures.length),
            sync: Array.from(sources.values()),
          })
          return result
        } finally {
          unlisten()
        }
      }),
    invalidate: ({ data }) => {
      const changed = data.filter((s) => s.phase === 'updated')
      return changed.length ? [qk.appstoreCacheInfo(), qk.apps(null), ...changed.map((s) => qk.apps(s.source_id))] : []
    },
    onSuccess: (data) => {
      const failed = data.filter((s) => s.phase === 'failed')
      if (failed.length) {
        const names = failed.map((s) => s.source_name).join(', ')
        toast.error(i18n.t('ui.appStore.sourcesFailed', { names }))
      } else
        toast.success(
          i18n.t(data.some((s) => s.phase === 'updated') ? 'ui.appstore.syncDone' : 'ui.appStore.unchanged')
        )
    },
  })
  return { syncing: !!task || sync.isPending, progress: task?.sync, start: sync.mutate }
}

export function useApps(sourceId: string | null) {
  return useQuery({
    queryKey: qk.apps(sourceId),
    queryFn: () => commands.listApps(sourceId),
    enabled: !!sourceId,
    staleTime: 60_000,
    gcTime: 10 * 60_000,
  })
}

export function useAppDetail(sourceId: string, appKey: string) {
  return useQuery({
    queryKey: qk.appDetail(sourceId, appKey),
    queryFn: () => commands.getAppDetail(sourceId, appKey),
    enabled: !!sourceId && !!appKey,
  })
}

export function useAppIcon(sourceId: string, appKey: string) {
  return useQuery({
    queryKey: qk.appIcon(sourceId, appKey),
    queryFn: () => commands.getAppIcon(sourceId, appKey),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  })
}

export function useAppStoreSettings() {
  return useQuery({
    queryKey: qk.appstoreSettings(),
    queryFn: () => commands.getAppstoreSettings(),
  })
}

export function useUpdateAppStoreSettings(onSaved: (settings: AppstoreSettings) => void) {
  const qc = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: (settings: AppstoreSettings) => commands.updateAppstoreSettings(settings),
    invalidate: [['appstore']],
    onSuccess: (saved) => {
      qc.setQueryData(qk.appstoreSettings(), saved)
      onSaved(saved)
    },
  })
}

export function useAppStoreCacheInfo() {
  return useQuery({
    queryKey: qk.appstoreCacheInfo(),
    queryFn: () => commands.getAppstoreCacheInfo(),
  })
}

export function useClearAppStoreCache() {
  return useInvalidatingMutation({
    mutationFn: () => commands.clearAppstoreCache(),
    invalidate: [qk.appstoreCacheInfo(), ['appstore']],
  })
}
