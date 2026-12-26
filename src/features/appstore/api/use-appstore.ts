import { Channel } from '@tauri-apps/api/core'
import { batchState, trackTask, useTask } from '@/features/tasks/model/tasks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import { commands, type AppstoreSyncProgress, type AppstoreSettings } from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import i18n from '@/app/i18n'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function useAppStoreSync() {
  const task = useTask('templates', null)
  const sync = useInvalidatingMutation({
    mutationFn: () =>
      trackTask(null, { kind: 'templates', title: 'ui.tasks.syncTemplates', name: '' }, async (update) => {
        const sources = new Map<string, AppstoreSyncProgress>()
        const progress = new Channel<AppstoreSyncProgress>((source) => {
          sources.set(source.source_id, source)
          update({ sync: Array.from(sources.values()) })
        })
        const result = await commands.syncAppstore(progress)
        for (const source of result) sources.set(source.source_id, source)
        const failures = result.filter((s) => s.phase === 'failed').length
        update({ state: batchState(result.length - failures, failures), sync: Array.from(sources.values()) })
        return result
      }),
    invalidate: ({ data }) => {
      const changed = data.filter((s) => s.phase === 'updated')
      return changed.length
        ? [
            qk.appstoreCacheInfo(),
            qk.apps(null),
            ...changed.flatMap((s) => [qk.apps(s.source_id), qk.appIcons(s.source_id)]),
          ]
        : []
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
  })
}

export function useVisibleAppIcons(sourceId: string | undefined, appKeys: string[]) {
  const client = useQueryClient()
  const uniqueKeys = [...new Set(appKeys)].sort()
  const missingKeys = sourceId
    ? uniqueKeys.filter((key) => client.getQueryData<string>(qk.appIcons(sourceId, [key])) === undefined)
    : []
  const batch = useQuery({
    queryKey: qk.appIcons(sourceId ?? '', missingKeys),
    queryFn: async () => {
      const icons = await commands.getAppIcons(sourceId!, missingKeys)
      for (const [key, icon] of Object.entries(icons)) {
        client.setQueryData(qk.appIcons(sourceId!, [key]), icon)
      }
      return icons
    },
    enabled: !!sourceId && missingKeys.length > 0,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  })
  return new Map(
    uniqueKeys.map((key) => [
      key,
      (sourceId ? client.getQueryData<string>(qk.appIcons(sourceId, [key])) : undefined) ?? batch.data?.[key] ?? '',
    ])
  )
}

export function useAppStoreSettings() {
  return useQuery({
    queryKey: qk.appstoreSettings(),
    queryFn: () => commands.getAppstoreSettings(),
  })
}

export function useUpdateAppStoreSettings() {
  const qc = useQueryClient()
  return useInvalidatingMutation({
    mutationFn: (settings: AppstoreSettings | null) => commands.updateAppstoreSettings(settings),
    onSuccess: (saved) => {
      const previous = qc.getQueryData<AppstoreSettings>(qk.appstoreSettings())
      for (const source of previous?.sources ?? []) {
        if (!saved.sources.some((next) => next.id === source.id && next.repo_url === source.repo_url)) {
          qc.removeQueries({ queryKey: qk.apps(source.id) })
          qc.removeQueries({ queryKey: qk.appIcons(source.id) })
        }
      }
      qc.removeQueries({ queryKey: qk.apps(null) })
      qc.setQueryData(qk.appstoreSettings(), saved)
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
    invalidate: [['appstore']],
  })
}
