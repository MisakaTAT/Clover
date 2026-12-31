import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, Download, FileText, GitBranch, Loader2, Package, RefreshCw } from 'lucide-react'
import { useAppUpdate } from '@/app/app-updater'
import { useAppSettings, type UpdateCheckInterval } from '@/app/settings-store'
import { SettingsActionRow, SettingsGroup } from '@/pages/settings/settings-panel-shell'
import { FilterSelect } from '@/shared/components'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { MarkdownViewer } from '@/shared/components/markdown-viewer'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { REPOSITORY_URL } from '@/shared/lib/app-info'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { openExternalUrl } from '@/shared/lib/errors'
import { formatBytes } from '@/shared/lib/format'
import { Button } from '@/shared/ui/button'
import { Switch } from '@/shared/ui/switch'

export function GeneralUpdatesSection({ update }: { update: ReturnType<typeof useAppUpdate> }) {
  const { t } = useTranslation()
  const [notesOpen, setNotesOpen] = useState(false)
  const { settings, setAutoCheckUpdates, setAutoDownloadUpdates, setUpdateCheckInterval, setUpdateChannel } =
    useAppSettings()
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
  } = update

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

  return (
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
                variant="outline"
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
            <>
              <Button variant="outline" onClick={() => setNotesOpen(true)}>
                {t('ui.settings.about.releaseNotes')}
              </Button>
              <DialogPresence>
                {notesOpen && (
                  <StandardDialog
                    open
                    onOpenChange={setNotesOpen}
                    title={t('ui.settings.about.releaseNotes')}
                    icon={FileText}
                    widthClassName="w-[min(1024px,94vw)]"
                    heightClassName="h-[min(85vh,760px)] max-h-[85vh]"
                    bodyClassName="overscroll-contain wrap-anywhere select-text [&_div>*:first-child]:mt-0"
                    footer={<div className="flex justify-end">{releaseLink}</div>}
                  >
                    <MarkdownViewer content={notes} baseUrl={releaseUrl} />
                  </StandardDialog>
                )}
              </DialogPresence>
            </>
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
  )
}
