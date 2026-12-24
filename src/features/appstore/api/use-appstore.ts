import { trackTask } from '@/features/tasks/model/tasks'
import { useState } from 'react'
import { ComposeOutput } from '@/features/stacks/model/compose-output'
import { skipToken, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import {
  events,
  commands,
  type AppstoreSettings,
  type AppstoreSyncProgress,
  type InstallApp,
  type InstallStepEvent,
} from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import i18n from '@/app/i18n'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

const syncKey = ['appstore', 'sync'] as const
function useAppStoreSyncing() {
  return useIsMutating({ mutationKey: syncKey }) > 0
}

export function useAppStoreSync() {
  const client = useQueryClient()
  const syncing = useAppStoreSyncing()
  const progress = useQuery<AppstoreSyncProgress | null>({ queryKey: syncKey, queryFn: skipToken }).data ?? null
  const sync = useInvalidatingMutation({
    mutationKey: syncKey,
    mutationFn: () =>
      trackTask(null, { kind: 'templates', title: 'ui.appStore.sync', name: '' }, async (update) => {
        const unlisten = await events.appstoreSyncProgress.listen(({ payload }) => {
          client.setQueryData(syncKey, payload)
          update({ sync: payload })
        })
        try {
          return await commands.syncAppstore()
        } finally {
          unlisten()
        }
      }),
    onSettled: () => {
      client.setQueryData(syncKey, null)
    },
    invalidate: [['appstore']],
    onSuccess: () => {
      toast.success(i18n.t('ui.appstore.syncDone'))
    },
  })
  return { syncing, progress, start: sync.mutate }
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

const MAX_OUTPUT_CHARS = 64 * 1024
const emptyOutput = { text: '', truncated: false }

export function useInstallApp(envId: string) {
  const qc = useQueryClient()
  const [step, setStep] = useState<InstallStepEvent | null>(null)
  const [output, setOutput] = useState(emptyOutput)
  const install = useMutation({
    mutationFn: async (req: InstallApp) => {
      setStep(null)
      setOutput(emptyOutput)
      const buffer = new ComposeOutput(MAX_OUTPUT_CHARS)
      const publish = () => {
        const text = buffer.text
        const truncated = buffer.truncated
        setOutput((old) => (old.text === text && old.truncated === truncated ? old : { text, truncated }))
      }
      // Subscribe before invoking Compose so even a fast install delivers its first chunk.
      const unlisten = await events.installStepEvent.listen(({ payload }) => {
        const chunk = payload.output_chunk
        if (chunk != null) {
          buffer.write(chunk)
          publish()
        } else {
          setStep(payload)
        }
      })
      try {
        return await commands.installApp(envId, req)
      } finally {
        unlisten()
        buffer.finish()
        publish()
      }
    },
    gcTime: 0,
    // Compose may fail after registration or after starting some services.
    onSettled: () =>
      Promise.all(
        [
          qk.stacks(envId),
          qk.externalStacks(envId),
          qk.dockerAccess(envId),
          qk.dashboard(envId),
          qk.containers(envId),
          qk.networks(envId),
          qk.volumes(envId),
          qk.images(envId),
        ].map((queryKey) => qc.invalidateQueries({ queryKey }))
      ),
  })
  return { install, step, output }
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
