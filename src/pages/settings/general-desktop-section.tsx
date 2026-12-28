import { useTranslation } from 'react-i18next'
import { Bell, Monitor } from 'lucide-react'
import { events, labels } from '@/features/automation/model/options'
import { SettingsActionRow, SettingsGroup } from '@/pages/settings/settings-panel-shell'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Switch } from '@/shared/ui/switch'
import type { DesktopSettings } from '@/types/app-bindings'

interface GeneralDesktopSectionProps {
  preferences: DesktopSettings
  loaded: boolean
  busy: boolean
  isError: boolean
  onRetry: () => void
  onChange: (next: DesktopSettings) => void
}

export function GeneralDesktopSection({
  preferences,
  loaded,
  busy,
  isError,
  onRetry,
  onChange,
}: GeneralDesktopSectionProps) {
  const { t } = useTranslation()
  const subscriptions = preferences.desktop_notification_events

  return (
    <SettingsGroup>
      {isError && (
        <SettingsActionRow
          title={t('ui.settings.general.desktop.loadFailed')}
          action={
            <Button variant="outline" onClick={onRetry}>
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
              disabled={busy || !loaded}
              checked={preferences[field]}
              onCheckedChange={(checked) => onChange({ ...preferences, [field]: checked })}
            />
          }
        />
      ))}
      {preferences.desktop_notifications && (
        <fieldset
          className="grid min-w-0 gap-x-4 gap-y-2 px-4 pb-4 text-sm @sm:grid-cols-2 @3xl:grid-cols-3"
          disabled={busy}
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
                disabled={busy}
                checked={subscriptions.includes(event)}
                onCheckedChange={(checked) => {
                  const next = checked ? [...subscriptions, event] : subscriptions.filter((key) => key !== event)
                  onChange({ ...preferences, desktop_notification_events: next })
                }}
              />
              {t(labels[event])}
            </label>
          ))}
        </fieldset>
      )}
    </SettingsGroup>
  )
}
