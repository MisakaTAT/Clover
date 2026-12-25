import { useEffect, useSyncExternalStore } from 'react'
import { Channel } from '@tauri-apps/api/core'
import { z } from 'zod'
import { commands, type UpdateChannel, type UpdateProgress } from '@/types/app-bindings'
import { DEFAULT_SETTINGS, useAppSettings } from '@/app/settings-store'
import i18n from '@/app/i18n'
import { APP_NAME, APP_VERSION } from '@/shared/lib/app-info'
import { toast } from '@/shared/components/toast'
import { getErrorDescription, getErrorMessage } from '@/shared/lib/errors'

const cacheKey = (channel: UpdateChannel) => 'clover-update-' + channel
const CHECK_INTERVAL = 6 * 60 * 60_000
const FIRST_RETRY = 30 * 60_000
const cacheSchema = z.object({
  currentVersion: z.literal(APP_VERSION),
  checkedAt: z.number().nonnegative(),
  release: z
    .object({ version: z.string().min(1), body: z.string().optional(), date: z.string().optional() })
    .nullable(),
})

type Release = z.infer<typeof cacheSchema>['release']
interface UpdateState {
  updateStatus: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'installing' | 'installed' | 'error'
  pendingUpdate: Release
  downloadedBytes: number
  totalBytes: number | null
}

function readCache(channel: UpdateChannel) {
  try {
    const raw = localStorage.getItem(cacheKey(channel))
    if (!raw) return
    const cache = cacheSchema.parse(JSON.parse(raw))
    if (cache.checkedAt <= Date.now()) return cache
  } catch {
    // A missing or outdated cache just means we need a fresh check.
  }
}

export function createAppUpdater(channel: UpdateChannel = DEFAULT_SETTINGS.updateChannel) {
  const cache = readCache(channel)
  let state: UpdateState = {
    updateStatus: cache?.release
      ? 'available'
      : cache && cache.checkedAt + CHECK_INTERVAL > Date.now()
        ? 'latest'
        : 'idle',
    pendingUpdate: cache?.release ?? null,
    downloadedBytes: 0,
    totalBytes: null,
  }
  const listeners = new Set<() => void>()
  let nextCheck = Math.max(Date.now() + 30_000, cache ? cache.checkedAt + CHECK_INTERVAL : 0)
  let expiry: number | undefined
  let retryDelay = FIRST_RETRY
  let timer: number | undefined
  let enabled = false
  let inFlight: Promise<void> | undefined
  let autoDownload = false
  let installing: Promise<void> | undefined

  function publish(patch: Partial<UpdateState>) {
    state = { ...state, ...patch }
    listeners.forEach((listener) => listener())
  }

  function expireLatest(at: number) {
    window.clearTimeout(expiry)
    expiry = window.setTimeout(
      () => {
        if (state.updateStatus === 'latest') publish({ updateStatus: 'idle' })
      },
      Math.max(0, at - Date.now())
    )
  }
  if (cache && state.updateStatus === 'latest') expireLatest(cache.checkedAt + CHECK_INTERVAL)

  function schedule() {
    window.clearTimeout(timer)
    if (
      !enabled ||
      inFlight ||
      installing ||
      state.updateStatus === 'installed' ||
      document.hidden ||
      !document.hasFocus()
    )
      return
    timer = window.setTimeout(
      () => {
        if (!document.hidden && document.hasFocus()) void request('auto')
      },
      Math.max(0, nextCheck - Date.now())
    )
  }

  function remember(release: Release) {
    const checkedAt = Date.now()
    nextCheck = checkedAt + CHECK_INTERVAL
    retryDelay = FIRST_RETRY
    if (!release) expireLatest(nextCheck)
    try {
      localStorage.setItem(cacheKey(channel), JSON.stringify({ currentVersion: APP_VERSION, checkedAt, release }))
    } catch {
      // Updates still work if storage is unavailable.
    }
    publish({ updateStatus: release ? 'available' : 'latest', pendingUpdate: release })
  }

  async function check(prefetch: boolean) {
    try {
      const result = await commands.checkAppUpdate(channel, prefetch)
      if (!result && state.updateStatus === 'checking') toast.success(i18n.t('ui.settings.general.update.toastLatest'))
      remember(result && { version: result.version, date: result.date ?? undefined, body: result.body ?? undefined })
      // Auto-download may have been enabled while this check was running.
      if (result && autoDownload && !prefetch) nextCheck = Date.now()
    } catch (error) {
      nextCheck = Date.now() + retryDelay
      retryDelay = Math.min(CHECK_INTERVAL, retryDelay * 2)
      if (state.updateStatus !== 'checking') return
      publish({ updateStatus: state.pendingUpdate ? 'available' : 'error' })
      toast.error(getErrorMessage(error, i18n.t('ui.settings.general.update.toastCheckFailed')), {
        description: getErrorDescription(error, i18n.t('ui.settings.general.update.toastCheckFailedDesc')),
      })
    }
  }

  function request(action: 'auto' | 'check') {
    if (installing || state.updateStatus === 'installed') return
    if (action === 'check') publish({ updateStatus: 'checking' })
    inFlight ??= check(autoDownload).finally(() => {
      inFlight = undefined
      schedule()
    })
    return inFlight
  }

  async function installVersion(selected: string) {
    if (inFlight) {
      await inFlight
      if (state.pendingUpdate?.version !== selected) return
    }
    const progress = new Channel<UpdateProgress>()
    progress.onmessage = (event) => {
      if (state.updateStatus !== 'downloading') return
      if (event.status === 'installing') publish({ updateStatus: 'installing' })
      else publish({ downloadedBytes: event.bytes, totalBytes: event.total })
    }
    publish({ updateStatus: 'downloading', downloadedBytes: 0, totalBytes: null })
    try {
      const result = await commands.installAppUpdate(channel, selected, progress)
      if (result.status === 'changed') {
        const { release = null } = result
        remember(
          release && { version: release.version, date: release.date ?? undefined, body: release.body ?? undefined }
        )
        toast.info(i18n.t('ui.settings.general.update.changed'))
      } else if (result.status === 'cancelled') {
        publish({ updateStatus: 'available', downloadedBytes: 0, totalBytes: null })
      } else {
        publish({ updateStatus: 'installed' })
        toast.success(i18n.t('ui.settings.general.update.toastInstalled', { name: APP_NAME, version: selected }), {
          description: i18n.t('ui.settings.general.update.toastInstalledDesc'),
        })
      }
    } catch (error) {
      publish({ updateStatus: 'available' })
      toast.error(getErrorMessage(error, i18n.t('ui.settings.general.update.toastInstallFailed')), {
        description: getErrorDescription(error, i18n.t('ui.settings.general.update.toastInstallFailedDesc')),
      })
    } finally {
      progress.onmessage = () => {}
    }
  }

  function install() {
    if (!state.pendingUpdate || state.updateStatus === 'installed') return
    installing ??= installVersion(state.pendingUpdate.version).finally(() => {
      installing = undefined
      schedule()
    })
    return installing
  }

  async function restart() {
    try {
      await commands.restartApp()
    } catch (error) {
      toast.error(getErrorMessage(error, i18n.t('ui.settings.general.update.restartFailed')), {
        description: getErrorDescription(error, i18n.t('ui.settings.general.update.restartFailedDesc')),
      })
    }
  }

  async function cancel() {
    if (state.updateStatus !== 'downloading') return
    try {
      await commands.cancelAppUpdate(false)
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    snapshot: () => state,
    badge: () => (state.updateStatus === 'installed' ? undefined : state.pendingUpdate?.version),
    check: () => request('check'),
    install,
    restart,
    cancel,
    start(download = false) {
      autoDownload = download
      enabled = true
      if (download && state.pendingUpdate) nextCheck = Date.now()
      schedule()
      window.addEventListener('focus', schedule)
      window.addEventListener('blur', schedule)
      document.addEventListener('visibilitychange', schedule)
      return () => {
        enabled = false
        autoDownload = false
        if (download) void commands.cancelAppUpdate(true).catch(() => undefined)
        window.clearTimeout(timer)
        window.removeEventListener('focus', schedule)
        window.removeEventListener('blur', schedule)
        document.removeEventListener('visibilitychange', schedule)
      }
    },
  }
}

const updaters = {
  stable: createAppUpdater('stable'),
  preview: createAppUpdater('preview'),
}

function useChannelUpdater() {
  return updaters[useAppSettings().settings.updateChannel]
}

export function useUpdateBadge() {
  const updater = useChannelUpdater()
  return useSyncExternalStore(updater.subscribe, updater.badge)
}

export function useAppUpdate() {
  const updater = useChannelUpdater()
  const state = useSyncExternalStore(updater.subscribe, updater.snapshot)
  return {
    ...state,
    currentVersion: APP_VERSION,
    handleCheckUpdate: updater.check,
    handleInstallUpdate: updater.install,
    handleRestartApp: updater.restart,
    handleCancelUpdate: updater.cancel,
  }
}

export function useAutoUpdates() {
  const { settings } = useAppSettings()
  const updater = useChannelUpdater()
  useEffect(() => {
    if (import.meta.env.PROD && settings.autoCheckUpdates) return updater.start(settings.autoDownloadUpdates)
  }, [settings.autoCheckUpdates, settings.autoDownloadUpdates, updater])
}
