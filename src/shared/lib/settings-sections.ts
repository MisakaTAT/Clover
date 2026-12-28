import { usePageParams } from '@/shared/hooks/use-page-params'
import { APP_PATHS } from '@/shared/lib/app-router'
import { TemplateIcon } from '@/shared/lib/resource-icons'
import { AppWindow, Globe, Fingerprint, Bug, CircleHelp, Keyboard, TerminalSquare, type LucideIcon } from 'lucide-react'

type SettingsSectionKey =
  'general' | 'network' | 'appstore' | 'hotkeys' | 'terminal' | 'about' | 'debug' | 'ssh-security'

interface SettingsSection {
  key: SettingsSectionKey
  titleKey: `ui.settings.nav.${Exclude<SettingsSectionKey, 'ssh-security'> | 'sshSecurity'}`
  icon: LucideIcon
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { key: 'general', titleKey: 'ui.settings.nav.general', icon: AppWindow },
  { key: 'network', titleKey: 'ui.settings.nav.network', icon: Globe },
  { key: 'appstore', titleKey: 'ui.settings.nav.appstore', icon: TemplateIcon },
  { key: 'ssh-security', titleKey: 'ui.settings.nav.sshSecurity', icon: Fingerprint },
  { key: 'hotkeys', titleKey: 'ui.settings.nav.hotkeys', icon: Keyboard },
  { key: 'terminal', titleKey: 'ui.settings.nav.terminal', icon: TerminalSquare },
  { key: 'debug', titleKey: 'ui.settings.nav.debug', icon: Bug },
  { key: 'about', titleKey: 'ui.settings.nav.about', icon: CircleHelp },
]

export function settingsPath(key: SettingsSectionKey) {
  return key === 'general' ? APP_PATHS.settings : APP_PATHS.settings + '?tab=' + key
}

export function useSettingsSections() {
  const params = usePageParams()
  const key = params.get('tab')
  const sections = SETTINGS_SECTIONS
  return { sections, activeSection: sections.find((item) => item.key === key) ?? sections[0] }
}
