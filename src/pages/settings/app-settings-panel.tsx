import { MarkdownViewer } from '@/shared/components/markdown-viewer'
import { events, labels } from '@/features/automation/model/options'
import { qk } from '@/shared/api/query-keys'
import { BackupActions } from '@/features/backup/ui/backup-actions'
import { Checkbox } from '@/shared/ui/checkbox'
import { Switch } from '@/shared/ui/switch'
import { useTranslation } from 'react-i18next'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { commands, type DesktopSettings } from '@/types/app-bindings'
import { useAppUpdate } from '@/app/app-updater'
import { REPOSITORY_URL } from '@/shared/lib/app-info'
import {
  ArrowUpRight,
  Archive,
  Bell,
  Check,
  Download,
  FileText,
  Languages,
  Loader2,
  Monitor,
  Palette,
  RefreshCw,
  Package,
  GitBranch,
} from 'lucide-react'
import { LANGUAGE_LABELS, SUPPORTED_LANGUAGES, type LanguageSetting } from '@/app/i18n'
import { useAppSettings, type UpdateCheckInterval } from '@/app/settings-store'
import { runThemeTransition, useTheme } from '@/app/theme'
import { SettingsActionRow, SettingsGroup, SettingsResetCard } from '@/pages/settings/settings-panel-shell'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { formatBytes } from '@/shared/lib/format'
import { openExternalUrl, toastAppError } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/lib/utils'
import { FilterSelect, toast } from '@/shared/components'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  close_to_tray: true,
  desktop_notifications: false,
  desktop_notification_events: [...events],
}

const THEME_OPTIONS = [
  { value: 'system', labelKey: 'ui.settings.general.theme.system', descKey: 'ui.settings.general.theme.systemDesc' },
  { value: 'light', labelKey: 'ui.settings.general.theme.light', descKey: 'ui.settings.general.theme.lightDesc' },
  { value: 'dark', labelKey: 'ui.settings.general.theme.dark', descKey: 'ui.settings.general.theme.darkDesc' },
] as const

function ThemePreview({ theme }: { theme: (typeof THEME_OPTIONS)[number]['value'] }) {
  return (
    <div
      aria-hidden
      className="relative aspect-[16/10] overflow-hidden rounded-md border border-black/10 dark:border-white/10"
    >
      {(['light', 'dark'] as const).map((mode) => (
        <div
          key={mode}
          hidden={theme !== 'system' && theme !== mode}
          style={{
            clipPath: theme === 'system' && mode === 'dark' ? 'polygon(55% 0,100% 0,100% 100%,45% 100%)' : undefined,
          }}
          className={cn(
            'absolute inset-0 flex',
            mode === 'dark' ? 'bg-zinc-900 text-zinc-100' : 'bg-white text-slate-800'
          )}
        >
          <div className="flex w-[14%] flex-col items-center gap-1 bg-current/10 py-1.5">
            <span className="size-1.5 rounded-xs bg-blue-500" />
            <span className="size-1 rounded-xs bg-current/30" />
            <span className="size-1 rounded-xs bg-current/30" />
          </div>
          <div className="hidden w-[25%] space-y-1 bg-current/5 px-1 py-2 @sm:block">
            <div className="h-1 w-2/3 rounded-full bg-current/30" />
            <div className="h-1.5 rounded-xs bg-blue-500/25" />
            <div className="h-1 w-3/4 rounded-full bg-current/15" />
          </div>
          <div className="flex flex-1 flex-col gap-1 p-1.5">
            <div className="flex items-center justify-between">
              <div className="h-1 w-2/5 rounded bg-current/60" />
              <div className="h-1.5 w-1/5 rounded-xs bg-blue-500" />
            </div>
            {[1, 2].map((i) => (
              <div key={i} className="flex flex-1 items-center gap-1 rounded-xs border border-current/10 px-1">
                <div className="size-1 rounded-full bg-emerald-500" />
                <div className="h-1 w-1/2 rounded bg-current/20" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export function GeneralSettingsPanel() {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
  const {
    settings,
    updateLanguage,
    setAutoCheckUpdates,
    setAutoDownloadUpdates,
    setUpdateCheckInterval,
    setUpdateChannel,
    resetGeneralSettings,
  } = useAppSettings()

  const client = useQueryClient()
  const savingDesktop = useIsMutating({ mutationKey: qk.desktopSettings() }) > 0
  const desktop = useQuery({
    queryKey: qk.desktopSettings(),
    queryFn: () => commands.getDesktopSettings(),
    enabled: !savingDesktop,
  })
  const saveDesktop = useMutation({
    mutationKey: qk.desktopSettings(),
    mutationFn: (next: DesktopSettings) => commands.updateDesktopSettings(next),
    onSuccess: (saved) => client.setQueryData(qk.desktopSettings(), saved),
    onError: (error) => toastAppError(error, t('ui.settings.general.desktop.saveFailed')),
  })
  const desktopBusy = desktop.isFetching || savingDesktop
  const preferences = desktop.data ?? DEFAULT_DESKTOP_SETTINGS
  const subscriptions = preferences.desktop_notification_events

  const {
    updateStatus,
    pendingUpdate,
    downloadedBytes,
    totalBytes,
    checkError,
    lastSuccessfulCheckAt,
    currentVersion,
    handleCheckUpdate,
    handleInstallUpdate,
    handleRestartApp,
    handleCancelUpdate,
  } = useAppUpdate()
  const transferring = updateStatus === 'downloading' || updateStatus === 'installing'
  const busy = updateStatus === 'checking' || transferring || updateStatus === 'installed'
  const actionBusy = updateStatus === 'checking' || transferring
  const notes = pendingUpdate?.body?.trim()
  const releaseUrl = pendingUpdate
    ? REPOSITORY_URL + '/releases/tag/v' + encodeURIComponent(pendingUpdate.version.replace(/^v/, ''))
    : ''
  const releaseLink = pendingUpdate && (
    <Button variant="ghost" className="text-muted-foreground" onClick={() => void openExternalUrl(releaseUrl)}>
      {t('ui.settings.general.update.viewRelease')}
      <ArrowUpRight />
    </Button>
  )
  const percent =
    totalBytes !== null && totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : null
  const formatProgress = () => {
    if (downloadedBytes <= 0) return t('ui.settings.general.update.progressPreparing')
    if (totalBytes !== null && totalBytes > 0) {
      return formatBytes(downloadedBytes) + ' / ' + formatBytes(totalBytes)
    }
    return t('ui.settings.general.update.progressDownloaded', { size: formatBytes(downloadedBytes) })
  }
  const updateDescription =
    checkError ??
    (updateStatus === 'installing'
      ? t('ui.settings.general.update.installing')
      : updateStatus === 'downloading'
        ? t('ui.settings.general.update.downloadingDesc', { progress: formatProgress() })
        : updateStatus === 'installed'
          ? t('ui.settings.general.update.installedDesc')
          : updateStatus === 'latest'
            ? t('ui.settings.general.update.latestDesc')
            : pendingUpdate
              ? pendingUpdate.date
                ? t('ui.settings.general.update.availableDescWithDate', {
                    version: pendingUpdate.version,
                    date: formatDateTimeString(pendingUpdate.date),
                  })
                : t('ui.settings.general.update.availableDesc', { version: pendingUpdate.version })
              : t('ui.settings.general.update.description'))
  const updateActionLabel =
    updateStatus === 'installing'
      ? t('ui.settings.general.update.installing')
      : updateStatus === 'checking'
        ? t('ui.settings.general.update.checking')
        : updateStatus === 'downloading'
          ? t('ui.settings.general.update.downloadingAction') + (percent == null ? '' : ' ' + percent + '%')
          : pendingUpdate
            ? t('ui.settings.general.update.install', { version: pendingUpdate.version })
            : t('ui.settings.general.update.check')

  const updateSummary =
    updateStatus === 'installing'
      ? t('ui.settings.general.update.installing')
      : updateStatus === 'checking'
        ? t('ui.settings.general.version.checking')
        : updateStatus === 'downloading'
          ? t('ui.settings.general.version.downloading')
          : updateStatus === 'installed'
            ? t('ui.settings.general.version.installed')
            : updateStatus === 'available'
              ? t('ui.settings.general.version.available', { version: pendingUpdate?.version ?? '' }).trim()
              : updateStatus === 'error'
                ? t('ui.settings.general.version.error')
                : updateStatus === 'latest'
                  ? t('ui.settings.general.version.latest')
                  : t('ui.settings.general.version.notChecked')

  const activeTheme = THEME_OPTIONS.find((option) => option.value === theme) ?? THEME_OPTIONS[0]

  return (
    <>
      <SettingsGroup>
        <div className="flex flex-col gap-3 px-4 py-3.5 @2xl:flex-row @2xl:items-center @2xl:justify-between @2xl:gap-6">
          <div className="flex min-w-0 items-center gap-3">
            <Palette aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <h2 className="text-sm font-medium">{t('ui.settings.general.theme.title')}</h2>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t(activeTheme.descKey)}</p>
            </div>
          </div>
          <div className="grid w-full shrink-0 grid-cols-3 gap-2.5 @2xl:w-[27rem]">
            {THEME_OPTIONS.map((option) => {
              const active = theme === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  title={t(option.descKey)}
                  className={cn(
                    'min-w-0 cursor-pointer rounded-lg border p-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                      : 'hover:border-primary/50 hover:bg-muted/30'
                  )}
                  onClick={(event) => {
                    if (active) return
                    runThemeTransition(event.currentTarget, () => setTheme(option.value))
                  }}
                >
                  <ThemePreview theme={option.value} />
                  <span className="mt-1.5 flex items-center justify-between gap-1 px-0.5 text-xs font-medium">
                    <span className={cn('truncate', active && 'text-primary')}>{t(option.labelKey)}</span>
                    <span
                      className={cn(
                        'flex size-3.5 shrink-0 items-center justify-center rounded-full border',
                        active ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40'
                      )}
                    >
                      {active && <Check className="size-2.5" strokeWidth={3} />}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        <SettingsActionRow
          icon={Languages}
          title={t('ui.settings.general.language.title')}
          description={t('ui.settings.general.language.description')}
          action={
            <FilterSelect
              size="default"
              className="w-48 max-w-full"
              label={t('ui.settings.general.language.title')}
              value={settings.language}
              onValueChange={(value) => updateLanguage(value as LanguageSetting)}
              options={[
                { value: 'system', label: t('ui.settings.general.language.system') },
                ...SUPPORTED_LANGUAGES.map((value) => ({ value, label: LANGUAGE_LABELS[value] })),
              ]}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup>
        {desktop.isError && (
          <SettingsActionRow
            title={t('ui.settings.general.desktop.loadFailed')}
            action={
              <Button variant="outline" onClick={() => void desktop.refetch()}>
                {t('ui.common.retry')}
              </Button>
            }
          />
        )}
        {(
          [
            ['close_to_tray', Monitor, t('ui.settings.general.desktop.closeToTray')],
            ['desktop_notifications', Bell, t('ui.settings.general.desktop.notifications')],
          ] as const
        ).map(([field, icon, label]) => (
          <SettingsActionRow
            key={field}
            icon={icon}
            title={label}
            action={
              <Switch
                aria-label={label}
                disabled={desktopBusy || !desktop.data}
                checked={preferences[field]}
                onCheckedChange={(checked) => saveDesktop.mutate({ ...preferences, [field]: checked })}
              />
            }
          />
        ))}
        {preferences.desktop_notifications && (
          <fieldset
            className="grid min-w-0 gap-x-4 gap-y-2 px-4 pb-4 text-sm @sm:grid-cols-2 @3xl:grid-cols-3"
            disabled={desktopBusy}
          >
            <legend className="pt-3 pb-2 text-xs font-medium text-muted-foreground">{t('ui.automation.events')}</legend>
            {events.map((event) => (
              <label
                key={event}
                className="flex cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed has-disabled:opacity-50"
              >
                <Checkbox
                  name="events"
                  value={event}
                  disabled={desktopBusy}
                  checked={subscriptions.includes(event)}
                  onCheckedChange={(checked) => {
                    const next = checked ? [...subscriptions, event] : subscriptions.filter((key) => key !== event)
                    saveDesktop.mutate({ ...preferences, desktop_notification_events: next })
                  }}
                />
                {t(labels[event])}
              </label>
            ))}
          </fieldset>
        )}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          icon={Package}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {t('ui.settings.general.version.title')}
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs select-text">{currentVersion}</span>
            </span>
          }
          description={
            <span role="status" className="tabular-nums" title={checkError ?? updateSummary}>
              {checkError ?? (updateStatus === 'error' && !pendingUpdate ? updateSummary : updateDescription)}
              {lastSuccessfulCheckAt !== null && (
                <span className="mt-0.5 block text-muted-foreground">
                  {t('ui.settings.general.update.lastChecked', {
                    time: formatDateTimeString(new Date(lastSuccessfulCheckAt).toISOString()),
                  })}
                </span>
              )}
            </span>
          }
          action={
            <>
              {updateStatus === 'downloading' && (
                <Button variant="ghost" onClick={() => void handleCancelUpdate()}>
                  {t('ui.common.cancel')}
                </Button>
              )}
              {pendingUpdate && !transferring && updateStatus !== 'installed' && (
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={busy}
                  title={t('ui.settings.general.update.check')}
                  aria-label={t('ui.settings.general.update.check')}
                  onClick={() => void handleCheckUpdate()}
                >
                  <RefreshCw />
                </Button>
              )}
              <Button
                variant={pendingUpdate ? 'default' : 'outline'}
                className="tabular-nums"
                onClick={() =>
                  void (updateStatus === 'installed'
                    ? handleRestartApp()
                    : pendingUpdate
                      ? handleInstallUpdate()
                      : handleCheckUpdate())
                }
                disabled={actionBusy}
              >
                {updateStatus === 'checking' || transferring ? (
                  <Loader2 className="animate-spin" />
                ) : updateStatus === 'installed' ? (
                  <RefreshCw />
                ) : pendingUpdate ? (
                  <Download />
                ) : (
                  <RefreshCw />
                )}
                {updateStatus === 'installed' ? t('ui.settings.general.update.restartNow') : updateActionLabel}
              </Button>
            </>
          }
        />
        {notes && (
          <SettingsActionRow
            icon={FileText}
            title={t('ui.settings.about.releaseNotes')}
            action={
              <Dialog>
                <DialogTrigger render={<Button variant="outline" />}>
                  {t('ui.settings.about.releaseNotes')}
                </DialogTrigger>
                <DialogContent className="flex h-[min(85vh,760px)] max-h-[85vh] flex-col overflow-hidden sm:max-w-5xl">
                  <DialogHeader className="pr-8">
                    <DialogTitle>{t('ui.settings.about.releaseNotes')}</DialogTitle>
                  </DialogHeader>
                  <div className="min-h-0 flex-1 overflow-auto overscroll-contain pr-2 wrap-anywhere select-text [&_div>*:first-child]:mt-0">
                    <MarkdownViewer content={notes} baseUrl={releaseUrl} />
                  </div>
                  <div className="flex justify-end border-t pt-3">{releaseLink}</div>
                </DialogContent>
              </Dialog>
            }
          />
        )}
        <SettingsActionRow
          icon={GitBranch}
          title={t('ui.settings.general.update.channel')}
          description={
            settings.updateChannel === 'preview'
              ? t('ui.settings.general.update.previewDesc')
              : t('ui.settings.general.update.stableDesc')
          }
          action={
            <FilterSelect
              size="default"
              className="w-48 max-w-full"
              label={t('ui.settings.general.update.channel')}
              value={settings.updateChannel}
              disabled={busy}
              onValueChange={(value) => setUpdateChannel(value === 'preview' ? 'preview' : 'stable')}
              options={[
                { value: 'stable', label: t('ui.settings.general.update.stable') },
                { value: 'preview', label: t('ui.settings.general.update.preview') },
              ]}
            />
          }
        />
        <SettingsActionRow
          icon={RefreshCw}
          title={t('ui.settings.general.update.automatic')}
          action={
            <Switch
              aria-label={t('ui.settings.general.update.automatic')}
              checked={settings.autoCheckUpdates}
              onCheckedChange={setAutoCheckUpdates}
            />
          }
        />
        <SettingsActionRow
          icon={RefreshCw}
          title={t('ui.settings.general.update.interval')}
          action={
            <SegmentedControl<UpdateCheckInterval>
              aria-label={t('ui.settings.general.update.interval')}
              value={settings.updateCheckInterval}
              disabled={!settings.autoCheckUpdates}
              onValueChange={setUpdateCheckInterval}
              className="w-full @md:w-auto"
              options={[
                { value: '30m', label: t('ui.settings.general.update.interval30m') },
                { value: '1h', label: t('ui.settings.general.update.interval1h') },
                { value: '6h', label: t('ui.settings.general.update.interval6h') },
                { value: '24h', label: t('ui.settings.general.update.interval24h') },
              ]}
            />
          }
        />
        <SettingsActionRow
          icon={Download}
          title={t('ui.settings.general.update.autoDownload')}
          description={t('ui.settings.general.update.autoDownloadDesc')}
          action={
            <Switch
              aria-label={t('ui.settings.general.update.autoDownload')}
              disabled={!settings.autoCheckUpdates}
              checked={settings.autoCheckUpdates && settings.autoDownloadUpdates}
              onCheckedChange={setAutoDownloadUpdates}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          icon={Archive}
          title={t('ui.backup.title')}
          description={t('ui.backup.description')}
          action={<BackupActions disabled={desktopBusy} />}
        />
      </SettingsGroup>
      <SettingsResetCard
        description={t('ui.settings.general.resetDesc')}
        disabled={busy || desktopBusy}
        onReset={async () => {
          try {
            await saveDesktop.mutateAsync(DEFAULT_DESKTOP_SETTINGS)
          } catch {
            return
          }
          resetGeneralSettings()
          toast.success(t('ui.settings.general.toastReset'))
        }}
      />
    </>
  )
}
