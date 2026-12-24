import HostKeys from '@/pages/host-keys'
import { NetworkSettingsPanel } from '@/pages/settings/network-settings-panel'
import { GeneralSettingsPanel } from '@/pages/settings/app-settings-panel'
import { AboutSettingsPanel } from '@/pages/settings/about-settings-panel'
import { AppStoreSettingsPanel } from '@/pages/settings/appstore-settings-panel'
import { DebugSettingsPanel } from '@/pages/settings/debug-settings-panel'
import { HotkeySettingsPanel } from '@/pages/settings/hotkey-settings-panel'
import { SettingsPanelShell } from '@/pages/settings/settings-panel-shell'
import { useSettingsSections } from '@/shared/lib/settings-sections'
import { TerminalSettingsPanel } from '@/pages/settings/terminal-settings-panel'

const panels = {
  general: GeneralSettingsPanel,
  network: NetworkSettingsPanel,
  terminal: TerminalSettingsPanel,
  appstore: AppStoreSettingsPanel,
  'ssh-security': HostKeys,
  hotkeys: HotkeySettingsPanel,
  debug: DebugSettingsPanel,
  about: AboutSettingsPanel,
}

export default function SettingsPage() {
  const { activeSection } = useSettingsSections()
  const Panel = panels[activeSection.key]
  return (
    <SettingsPanelShell key={activeSection.key}>
      <Panel />
    </SettingsPanelShell>
  )
}
