import { LoadingState } from '@/shared/components/loading-state'
import { useForwardEvents } from '@/features/port-forward/api/use-port-forwards'
import { useEffect } from 'react'
import { Router, useLocation } from 'wouter'
import { useTranslation } from 'react-i18next'
import Sider from '@/layouts/sider/sider'
import { usePageFind } from '@/shared/hooks/use-page-find'
import { PLATFORM_NAV } from '@/shared/lib/navigation'
import { NavigationDrawer } from '@/layouts/sider/navigation-drawer'
import { ForwardStatus } from '@/layouts/topbar/status-pills'
import { Topbar } from '@/layouts/topbar/topbar'
import Environments from '@/pages/environments'
import Workspace from '@/pages/workspace'
import { AutomationPage } from '@/features/automation/ui/automation-page'
import { ActivityPage } from '@/features/activity/ui/activity-page'
import { GitOpsPage } from '@/features/gitops/ui/gitops-page'
import { RegistriesPage } from '@/features/registries/ui/registries-page'
import PortForward from '@/pages/port-forward'
import SettingsPage from '@/pages/settings'
import TerminalPanel from '@/features/terminal/ui/terminal-panel'
import { CommandPaletteHost } from '@/features/command-palette/ui/command-palette-host'
import { EnvironmentContext } from '@/features/environments/model/environment-context'
import { useEnvironments, useEnvironmentHealth } from '@/features/environments/api/use-environments'
import { APP_PATHS, appLocation, environmentPath, parseEnvironmentPath } from '@/shared/lib/app-router'
import { useStoredPreference } from '@/shared/lib/use-stored-preference'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { KeepAlive } from '@/shared/components/keep-alive'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'

export default function Layout() {
  return (
    <Router hook={appLocation.hook} searchHook={appLocation.searchHook}>
      <LayoutContent />
    </Router>
  )
}

function LayoutContent() {
  const { t } = useTranslation()
  usePageFind()
  useForwardEvents()
  const [location, navigate] = useLocation()
  const [lastId, setLastId] = useStoredPreference('clover.activeEnvironmentId')
  const [mode, setMode] = useStoredPreference('clover.sidebarCollapsed', '0')
  const collapsed = mode === '1'
  const list = useEnvironments()
  const environments = list.data ?? []
  const health = useEnvironmentHealth(environments)
  const route = parseEnvironmentPath(location)
  const active =
    environments.find((e) => e.id === route?.envId) ?? environments.find((e) => e.id === lastId) ?? environments[0]
  const validRoute = route && active && route.envId === active.id && canOpenSection(route.section, active)
  const platform = PLATFORM_NAV.find(({ path }) => location === path)
  const globalPage = location === APP_PATHS.settings || !!platform
  const fallback = active ? environmentPath(active.id) : APP_PATHS.environments

  useEffect(() => {
    if (list.data) setLastId(active?.id ?? '')
  }, [list.data, active?.id, setLastId])

  useEffect(() => {
    if (list.data && !validRoute && !globalPage) {
      navigate(fallback, { replace: true })
    }
  }, [location, navigate, list.data, validRoute, globalPage, fallback])

  const topbar =
    validRoute || location === APP_PATHS.settings ? (
      <Topbar collapsed={collapsed} onToggle={() => setMode(collapsed ? '0' : '1')} />
    ) : null

  return (
    <EnvironmentContext.Provider value={{ active, environments, health }}>
      <CommandPaletteHost>
        <div className="flex h-screen overflow-hidden bg-background text-foreground select-none">
          <Sider collapsed={collapsed} />
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {platform && (
              <header className="flex shrink-0 items-center gap-2 px-4 pt-3 lg:sr-only">
                <NavigationDrawer />
                <h1 className="text-sm font-medium">{t(platform.title)}</h1>
              </header>
            )}
            {active ? (
              <Workspace
                key={active.id + active.connection_revision}
                environment={active}
                route={validRoute ? route : null}
              >
                {topbar}
              </Workspace>
            ) : (
              topbar
            )}
            {location === APP_PATHS.settings ? (
              <SettingsPage />
            ) : location === APP_PATHS.activity ? (
              <ActivityPage />
            ) : location === APP_PATHS.automation ? (
              <AutomationPage />
            ) : location === APP_PATHS.gitops ? (
              <GitOpsPage />
            ) : location === APP_PATHS.registries ? (
              <RegistriesPage />
            ) : location === APP_PATHS.portForward ? (
              <PortForward />
            ) : !list.data && list.error ? (
              <div className="m-auto max-w-md space-y-3 p-6 text-center text-sm">
                <p>{t('ui.env.loadError')}</p>
                <p className="text-muted-foreground">{getErrorMessage(list.error)}</p>
                <Button onClick={() => void list.refetch()}>{t('ui.common.retry')}</Button>
              </div>
            ) : !list.data ? (
              <LoadingState />
            ) : location === APP_PATHS.environments ? (
              <Environments forwardStatus={<ForwardStatus />} />
            ) : null}
            {environments
              .filter((e) => canOpenSection('terminal', e))
              .map((e) => (
                <KeepAlive
                  key={e.id + e.connection_revision}
                  lazy
                  show={route?.envId === e.id && route.section === 'terminal'}
                  className="motion-enter min-h-0 flex-1 overflow-hidden bg-background"
                >
                  <TerminalPanel envId={e.id} />
                </KeepAlive>
              ))}
          </main>
        </div>
      </CommandPaletteHost>
    </EnvironmentContext.Provider>
  )
}
