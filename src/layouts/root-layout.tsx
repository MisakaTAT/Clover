import { LoadingState } from '@/shared/components/loading-state'
import { useImageUpdateEvents } from '@/shared/api/events'
import { useForwardEvents } from '@/features/port-forward/api/use-port-forwards'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation } from 'wouter'
import { AppRouter } from '@/shared/components/app-router'
import { useTranslation } from 'react-i18next'
import Sider from '@/layouts/sider/sider'
import { usePageFind } from '@/shared/hooks/use-page-find'
import { useAppSettings } from '@/app/settings-store'
import { PLATFORM_NAV } from '@/shared/lib/navigation'
import { NavigationDrawer } from '@/layouts/sider/navigation-drawer'
import { ForwardStatus } from '@/layouts/topbar/status-pills'
import { Topbar } from '@/layouts/topbar/topbar'
import { CommandPaletteHost } from '@/features/command-palette/ui/command-palette-host'
import { EnvironmentContext } from '@/features/environments/model/environment-context'
import { useEnvironments, useEnvironmentHealth } from '@/features/environments/api/use-environments'
import type { ActiveTerminalPhase } from '@/features/terminal/ui/use-terminal-session'
import { APP_PATHS, environmentPath, parseEnvironmentPath } from '@/shared/lib/app-router'
import { useStoredPreference } from '@/shared/lib/use-stored-preference'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { KeepAlive } from '@/shared/components/keep-alive'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import type { Environment } from '@/features/environments/model/environment-schema'

const EMPTY_ENVIRONMENTS: Environment[] = []

const Environments = lazy(() => import('@/pages/environments'))
const Workspace = lazy(() => import('@/pages/workspace'))
const AutomationPage = lazy(() =>
  import('@/features/automation/ui/automation-page').then((m) => ({ default: m.AutomationPage }))
)
const ActivityPage = lazy(() =>
  import('@/features/activity/ui/activity-page').then((m) => ({ default: m.ActivityPage }))
)
const GitOPSPage = lazy(() => import('@/features/gitops/ui/gitops-page').then((m) => ({ default: m.GitOPSPage })))
const RegistriesPage = lazy(() =>
  import('@/features/registries/ui/registries-page').then((m) => ({ default: m.RegistriesPage }))
)
const PortForward = lazy(() => import('@/pages/port-forward'))
const SettingsPage = lazy(() => import('@/pages/settings'))
const TerminalPanel = lazy(() => import('@/features/terminal/ui/terminal-panel'))

export default function Layout() {
  return (
    <AppRouter>
      <GlobalShell />
    </AppRouter>
  )
}

function GlobalShell() {
  const { t } = useTranslation()
  const { settings } = useAppSettings()
  usePageFind(settings.hotkeys.pageSearch)
  useForwardEvents()
  useImageUpdateEvents()
  const [location, navigate] = useLocation()
  const [lastId, setLastId] = useStoredPreference('clover.activeEnvironmentId')
  const [defaultId, setDefaultId] = useStoredPreference('clover.defaultEnvironmentId')
  const [mode, setMode] = useStoredPreference('clover.sidebarCollapsed', '0')
  const [terminalHistory, setTerminalHistory] = useState<string[]>([])
  // Evicting a mounted terminal also closes its SSH session. Pin it from the start of the handshake.
  const [terminalSessions, setTerminalSessions] = useState(() => new Map<string, ActiveTerminalPhase>())
  const onSessionChange = useCallback((envId: string, phase?: ActiveTerminalPhase) => {
    setTerminalSessions((current) => {
      const next = new Map(current)
      if (phase) next.set(envId, phase)
      else next.delete(envId)
      return next
    })
  }, [])
  const collapsed = mode === '1'
  const list = useEnvironments()
  const environments = list.data ?? EMPTY_ENVIRONMENTS
  const health = useEnvironmentHealth(environments, location === APP_PATHS.environments)
  const route = parseEnvironmentPath(location)
  const requestedId = location === '/' ? defaultId : route?.envId
  const active =
    environments.find((e) => e.id === requestedId) ?? environments.find((e) => e.id === lastId) ?? environments[0]
  const validRoute = route && active && route.envId === active.id && canOpenSection(route.section, active)
  const platform = PLATFORM_NAV.find(({ path }) => location === path)
  const globalPage = location === APP_PATHS.settings || !!platform
  const fallback = active ? environmentPath(active.id) : APP_PATHS.environments

  useEffect(() => {
    if (!list.data) return
    setLastId(active?.id ?? '')
    if (defaultId && !list.data.some((env) => env.id === defaultId)) setDefaultId('')
  }, [list.data, active?.id, setLastId, defaultId, setDefaultId])

  useEffect(() => {
    if (route?.section !== 'terminal') return
    setTerminalHistory((current) => [route.envId, ...current.filter((id) => id !== route.envId)].slice(0, 3))
  }, [route?.envId, route?.section])

  useEffect(() => {
    if (list.data && !validRoute && !globalPage) {
      navigate(fallback, { replace: true })
    }
  }, [location, navigate, list.data, validRoute, globalPage, fallback])

  const toggleSidebar = useCallback(() => setMode(collapsed ? '0' : '1'), [collapsed, setMode])
  const topbar =
    validRoute || location === APP_PATHS.settings ? <Topbar collapsed={collapsed} onToggle={toggleSidebar} /> : null
  const environmentValue = useMemo(
    () => ({ active, environments, health, terminalSessions }),
    [active, environments, health, terminalSessions]
  )

  return (
    <EnvironmentContext.Provider value={environmentValue}>
      <CommandPaletteHost>
        <div className="flex h-screen overflow-hidden bg-background text-foreground">
          <Sider collapsed={collapsed} onToggle={toggleSidebar} />
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {platform && (
              <header className="flex shrink-0 items-center gap-2 px-4 pt-3 lg:sr-only">
                <NavigationDrawer />
                <h1 className="text-sm font-medium">{t(platform.title)}</h1>
              </header>
            )}
            {validRoute && active && route ? (
              <Suspense fallback={<LoadingState />}>
                <Workspace key={active.id + active.connection_revision} environment={active} route={route}>
                  {topbar}
                </Workspace>
              </Suspense>
            ) : (
              topbar
            )}
            <Suspense fallback={<LoadingState />}>
              {location === APP_PATHS.settings ? (
                <SettingsPage />
              ) : location === APP_PATHS.activity ? (
                <ActivityPage />
              ) : location === APP_PATHS.automation ? (
                <AutomationPage />
              ) : location === APP_PATHS.gitops ? (
                <GitOPSPage />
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
                <Environments defaultId={defaultId} onDefaultChange={setDefaultId} forwardStatus={<ForwardStatus />} />
              ) : null}
            </Suspense>
            {environments
              .filter(
                (e) =>
                  canOpenSection('terminal', e) &&
                  (terminalSessions.has(e.id) || terminalHistory.includes(e.id) || route?.envId === e.id)
              )
              .map((e) => (
                <KeepAlive
                  key={e.id + e.connection_revision}
                  lazy
                  show={route?.envId === e.id && route.section === 'terminal'}
                  className="motion-enter min-h-0 flex-1 overflow-hidden bg-background"
                >
                  <Suspense fallback={<LoadingState />}>
                    <TerminalPanel envId={e.id} onSessionChange={onSessionChange} />
                  </Suspense>
                </KeepAlive>
              ))}
          </main>
        </div>
      </CommandPaletteHost>
    </EnvironmentContext.Provider>
  )
}
