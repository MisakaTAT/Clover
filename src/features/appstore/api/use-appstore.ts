import { trackTask, useTask } from '@/features/tasks/model/tasks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { events, commands, type AppstoreSettings } from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import i18n from '@/app/i18n'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function useAppStoreSync() {
  const task = useTask('templates', null)
  const sync = useInvalidatingMutation({
    mutationFn: () =>
      trackTask(null, { kind: 'templates', title: 'ui.tasks.syncTemplates', name: '' }, async (update) => {
        const unlisten = await events.appstoreSyncProgress.listen(({ payload }) => {
          update({ sync: payload })
        })
        try {
          return await commands.syncAppstore()
        } finally {
          unlisten()
        }
      }),
    invalidate: [['appstore']],
    onSuccess: () => {
      toast.success(i18n.t('ui.appstore.syncDone'))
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
    queryFn: commands.getAppstoreSettings,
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
    queryFn: commands.getAppstoreCacheInfo,
  })
}

export function useClearAppStoreCache() {
  return useInvalidatingMutation({
    mutationFn: commands.clearAppstoreCache,
    invalidate: [qk.appstoreCacheInfo(), ['appstore']],
  })
}
