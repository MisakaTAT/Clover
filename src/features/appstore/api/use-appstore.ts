import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '@/shared/api/query-keys'
import {
  events,
  commands,
  type AppListItem,
  type AppstoreSettings,
  type AppstoreSyncProgress,
  type InstallApp,
  type InstallStepEvent,
} from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import i18n from '@/app/i18n'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'

export function useAppStoreSync() {
  return useInvalidatingMutation({
    mutationFn: commands.syncAppstore,
    invalidate: [['appstore']],
    onSuccess: () => {
      toast.success(i18n.t('ui.appstore.syncDone'))
    },
  })
}

export function useAppStoreSyncIndicator(active: boolean) {
  const [progress, setProgress] = useState<AppstoreSyncProgress | null>(null)

  useEffect(() => {
    if (!active) {
      setProgress(null)
      return
    }

    const unlistenPromise = events.appstoreSyncProgress.listen(({ payload }) => {
      setProgress((current) => {
        if (!current) {
          return {
            ...payload,
            percent: payload.total_objects > 0 ? Math.min(payload.percent ?? 0, 12) : 0,
          }
        }
        return payload
      })
    })

    return () => {
      void unlistenPromise.then((unlisten) => unlisten())
    }
  }, [active])

  return progress
}

export function useApps(sourceId: string | null) {
  return useQuery({
    queryKey: qk.apps(sourceId),
    queryFn: () => commands.listApps(sourceId),
    placeholderData: [] as AppListItem[],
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

export function useAppIcon(sourceId: string, appKey: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.appIcon(sourceId, appKey),
    queryFn: () => commands.getAppIcon(sourceId, appKey),
    enabled,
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
      // Subscribe before invoking Compose so even a fast install delivers its first chunk.
      const unlisten = await events.installStepEvent.listen(({ payload }) => {
        const chunk = payload.output_chunk
        if (chunk != null) {
          setOutput((previous) => {
            const text = previous.text + chunk
            return {
              text: text.slice(-MAX_OUTPUT_CHARS),
              truncated: previous.truncated || text.length > MAX_OUTPUT_CHARS,
            }
          })
        } else {
          setStep(payload)
        }
      })
      try {
        return await commands.installApp(envId, req)
      } finally {
        unlisten()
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
