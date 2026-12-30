import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Channel } from '@tauri-apps/api/core'
import { commands, type UpdateChannel, type UpdateProgress } from '@/types/app-bindings'
import { DEFAULT_SETTINGS, useAppSettings, type UpdateCheckInterval } from '@/app/settings-store'
import i18n from '@/app/i18n'
import { APP_NAME, APP_VERSION } from '@/shared/lib/app-info'
import { toast } from '@/shared/components/toast'
import { getErrorDescription, getErrorMessage } from '@/shared/lib/errors'

const cacheKey = (channel: UpdateChannel) => 'clover-update-' + channel
const STARTUP_DELAY = 10_000
const RETRY_DELAYS = [5, 15, 30, 60].map((minutes) => minutes * 60_000)
const UPDATE_CHECK_INTERVALS: Record<UpdateCheckInterval, number> = {
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
}
interface CachedRelease {
  version: string
  body?: string
  date?: string
}

type Release = CachedRelease | null
interface UpdateState {
  updateStatus: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'installing' | 'installed' | 'error'
  pendingUpdate: Release
  downloadedBytes: number
  totalBytes: number | null
  checkError: string | null
  lastSuccessfulCheckAt: number | null
}

function parseCache(value: unknown): { currentVersion: string; release: CachedRelease } | undefined {
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  if (record.currentVersion !== APP_VERSION) return
  const rel = record.release
  if (!rel || typeof rel !== 'object') return
  const r = rel as Record<string, unknown>
  if (typeof r.version !== 'string' || !r.version.length) return
  if (r.body !== undefined && typeof r.body !== 'string') return
  if (r.date !== undefined && typeof r.date !== 'string') return
  return {
    currentVersion: APP_VERSION,
    release: {
      version: r.version,
      ...(r.body !== undefined ? { body: r.body } : {}),
      ...(r.date !== undefined ? { date: r.date } : {}),
    },
  }
}

function readCache(channel: UpdateChannel) {
  try {
    const raw = localStorage.getItem(cacheKey(channel))
    if (!raw) return
    return parseCache(JSON.parse(raw))
  } catch {
    // A missing or outdated cache just means we need a fresh check.
  }
}

export function createAppUpdater(channel: UpdateChannel = DEFAULT_SETTINGS.updateChannel) {
  const cache = readCache(channel)
  let state: UpdateState = {
    updateStatus: cache ? 'available' : 'idle',
    pendingUpdate: cache?.release ?? null,
    downloadedBytes: 0,
    totalBytes: null,
    checkError: null,
    lastSuccessfulCheckAt: null,
  }
  const listeners = new Set<() => void>()
  let nextCheck = Date.now() + STARTUP_DELAY
  let lastSuccessfulAt: number | undefined
  let checkInterval = UPDATE_CHECK_INTERVALS[DEFAULT_SETTINGS.updateCheckInterval]
  let retryIndex = 0
  let timer: number | undefined
  let enabled = false
  let inFlight: Promise<void> | undefined
  let autoDownload = false
  let installing: Promise<void> | undefined

  function publish(patch: Partial<UpdateState>) {
    state = { ...state, ...patch }
    listeners.forEach((listener) => listener())
  }

  function schedule() {
    window.clearTimeout(timer)
    if (!enabled || inFlight || installing || state.updateStatus === 'installed') return
    timer = window.setTimeout(() => void request('auto'), Math.max(0, nextCheck - Date.now()))
  }

  function remember(release: Release) {
    const checkedAt = Date.now()
    lastSuccessfulAt = checkedAt
    nextCheck = checkedAt + checkInterval
    retryIndex = 0
    try {
      if (release) {
        localStorage.setItem(cacheKey(channel), JSON.stringify({ currentVersion: APP_VERSION, release }))
      } else {
        localStorage.removeItem(cacheKey(channel))
      }
    } catch {
      // Updates still work if storage is unavailable.
    }
    publish({
      updateStatus: release ? 'available' : 'latest',
      pendingUpdate: release,
      checkError: null,
      lastSuccessfulCheckAt: checkedAt,
    })
  }

  async function check(prefetch: boolean, manual: boolean) {
    try {
      const result = await commands.checkAppUpdate(channel, prefetch)
      if (!result && manual) toast.success(i18n.t('ui.settings.general.update.toastLatest'))
      remember(result && { version: result.version, date: result.date ?? undefined, body: result.body ?? undefined })
      // Auto-download may have been enabled while this check was running.
      if (result && autoDownload && !prefetch) nextCheck = Date.now()
    } catch (error) {
      nextCheck = Date.now() + Math.min(RETRY_DELAYS[retryIndex], checkInterval)
      retryIndex = Math.min(retryIndex + 1, RETRY_DELAYS.length - 1)
      const message = getErrorMessage(error, i18n.t('ui.settings.general.update.toastCheckFailed'))
      const description = getErrorDescription(error)
      publish({
        updateStatus: state.pendingUpdate ? 'available' : 'error',
        checkError: description ? message + ': ' + description : message,
      })
      if (manual) {
        toast.error(message, {
          description: description ?? i18n.t('ui.settings.general.update.toastCheckFailedDesc'),
        })
      }
    }
  }

  function request(action: 'auto' | 'check') {
    if (installing || state.updateStatus === 'installed') return
    if (action === 'check') publish({ updateStatus: 'checking', checkError: null })
    inFlight ??= check(autoDownload, action === 'check').finally(() => {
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
    start(
      download = false,
      interval = UPDATE_CHECK_INTERVALS[DEFAULT_SETTINGS.updateCheckInterval],
      immediate = false
    ) {
      autoDownload = download
      checkInterval = interval
      enabled = true
      if (immediate) nextCheck = Date.now()
      else if (download && state.pendingUpdate) nextCheck = Date.now()
      else if (lastSuccessfulAt) nextCheck = lastSuccessfulAt + checkInterval
      else nextCheck = Date.now() + STARTUP_DELAY
      schedule()
      const online = () => {
        if (state.checkError) {
          nextCheck = Date.now()
          schedule()
        }
      }
      window.addEventListener('focus', schedule)
      window.addEventListener('online', online)
      document.addEventListener('visibilitychange', schedule)
      return () => {
        enabled = false
        autoDownload = false
        if (download) void commands.cancelAppUpdate(true).catch(() => undefined)
        window.clearTimeout(timer)
        window.removeEventListener('focus', schedule)
        window.removeEventListener('online', online)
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
  const previous = useRef<{ enabled: boolean; channel: UpdateChannel } | null>(null)
  useEffect(() => {
    const enabled = import.meta.env.PROD && settings.autoCheckUpdates
    const immediate =
      previous.current !== null &&
      enabled &&
      (!previous.current.enabled || previous.current.channel !== settings.updateChannel)
    previous.current = { enabled, channel: settings.updateChannel }
    if (enabled) {
      return updater.start(
        settings.autoDownloadUpdates,
        UPDATE_CHECK_INTERVALS[settings.updateCheckInterval],
        immediate
      )
    }
  }, [
    settings.autoCheckUpdates,
    settings.autoDownloadUpdates,
    settings.updateCheckInterval,
    settings.updateChannel,
    updater,
  ])
}
