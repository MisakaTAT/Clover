import { useTranslation } from 'react-i18next'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive } from 'lucide-react'
import { useAppUpdate } from '@/app/app-updater'
import { useAppSettings } from '@/app/settings-store'
import { events } from '@/features/automation/model/options'
import { BackupActions } from '@/features/backup/ui/backup-actions'
import { GeneralAppearanceSection } from '@/pages/settings/general-appearance-section'
import { GeneralDesktopSection } from '@/pages/settings/general-desktop-section'
import { GeneralUpdatesSection } from '@/pages/settings/general-updates-section'
import { SettingsActionRow, SettingsGroup, SettingsResetCard } from '@/pages/settings/settings-panel-shell'
import { qk } from '@/shared/api/query-keys'
import { toast } from '@/shared/components'
import { toastAppError } from '@/shared/lib/errors'
import { commands, type DesktopSettings } from '@/types/app-bindings'

const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  close_to_tray: true,
  desktop_notifications: false,
  desktop_notification_events: [...events],
}

export function GeneralSettingsPanel() {
  const { t } = useTranslation()
  const { resetGeneralSettings } = useAppSettings()
  const update = useAppUpdate()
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
  const updateBusy =
    update.updateStatus === 'checking' ||
    update.updateStatus === 'downloading' ||
    update.updateStatus === 'installing' ||
    update.updateStatus === 'installed'

  return (
    <>
      <GeneralAppearanceSection />
      <GeneralDesktopSection
        preferences={preferences}
        loaded={Boolean(desktop.data)}
        busy={desktopBusy}
        isError={desktop.isError}
        onRetry={() => void desktop.refetch()}
        onChange={(next) => saveDesktop.mutate(next)}
      />
      <GeneralUpdatesSection update={update} />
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
        disabled={updateBusy || desktopBusy}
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
