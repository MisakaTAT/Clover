import { LoadingState } from '@/shared/components/loading-state'
import { useForwardEvents } from '@/features/port-forward/api/use-port-forwards'
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'wouter'
import { AppRouter } from '@/shared/components/app-router'
import { useTranslation } from 'react-i18next'
import Sider from '@/layouts/sider/sider'
import { usePageFind } from '@/shared/hooks/use-page-find'
import { PLATFORM_NAV } from '@/shared/lib/navigation'
import { NavigationDrawer } from '@/layouts/sider/navigation-drawer'
import { ForwardStatus } from '@/layouts/topbar/status-pills'
import { WorkspaceTasks } from '@/layouts/topbar/workspace-tasks'
import { Topbar } from '@/layouts/topbar/topbar'
import { CommandPaletteHost } from '@/features/command-palette/ui/command-palette-host'
import { EnvironmentContext } from '@/features/environments/model/environment-context'
import { useEnvironments, useEnvironmentHealth } from '@/features/environments/api/use-environments'
import { APP_PATHS, environmentPath, parseEnvironmentPath } from '@/shared/lib/app-router'
import { useStoredPreference } from '@/shared/lib/use-stored-preference'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { KeepAlive } from '@/shared/components/keep-alive'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'

const eagerModules =
  import.meta.env.MODE === 'test'
    ? await Promise.all([
        import('@/pages/environments'),
        import('@/pages/workspace'),
        import('@/features/automation/ui/automation-page'),
        import('@/features/activity/ui/activity-page'),
        import('@/features/gitops/ui/gitops-page'),
        import('@/features/registries/ui/registries-page'),
        import('@/pages/port-forward'),
        import('@/pages/settings'),
        import('@/features/terminal/ui/terminal-panel'),
      ])
    : null
const Environments = eagerModules?.[0].default ?? lazy(() => import('@/pages/environments'))
const Workspace = eagerModules?.[1].default ?? lazy(() => import('@/pages/workspace'))
const AutomationPage =
  eagerModules?.[2].AutomationPage ??
  lazy(() => import('@/features/automation/ui/automation-page').then((m) => ({ default: m.AutomationPage })))
const ActivityPage =
  eagerModules?.[3].ActivityPage ??
  lazy(() => import('@/features/activity/ui/activity-page').then((m) => ({ default: m.ActivityPage })))
const GitOPSPage =
  eagerModules?.[4].GitOPSPage ??
  lazy(() => import('@/features/gitops/ui/gitops-page').then((m) => ({ default: m.GitOPSPage })))
const RegistriesPage =
  eagerModules?.[5].RegistriesPage ??
  lazy(() => import('@/features/registries/ui/registries-page').then((m) => ({ default: m.RegistriesPage })))
const PortForward = eagerModules?.[6].default ?? lazy(() => import('@/pages/port-forward'))
const SettingsPage = eagerModules?.[7].default ?? lazy(() => import('@/pages/settings'))
const TerminalPanel = eagerModules?.[8].default ?? lazy(() => import('@/features/terminal/ui/terminal-panel'))

export default function Layout() {
  return (
    <AppRouter>
      <GlobalShell />
    </AppRouter>
  )
}

function EnvironmentShell({
  environment,
  route,
  children,
}: {
  environment: NonNullable<ReturnType<typeof useEnvironments>['data']>[number]
  route: NonNullable<ReturnType<typeof parseEnvironmentPath>>
  children: ReactNode
}) {
  return (
    <Workspace key={environment.id + environment.connection_revision} environment={environment} route={route}>
      {children}
    </Workspace>
  )
}

function GlobalShell() {
  const { t } = useTranslation()
  usePageFind()
  useForwardEvents()
  const [location, navigate] = useLocation()
  const [lastId, setLastId] = useStoredPreference('clover.activeEnvironmentId')
  const [defaultId, setDefaultId] = useStoredPreference('clover.defaultEnvironmentId')
  const [mode, setMode] = useStoredPreference('clover.sidebarCollapsed', '0')
  const [terminalHistory, setTerminalHistory] = useState<string[]>([])
  const collapsed = mode === '1'
  const list = useEnvironments()
  const environments = list.data ?? []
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
              <header className="flex shrink-0 items-center gap-2 px-4 pt-3 lg:justify-end lg:[&:not(:has([data-tasks]))]:sr-only">
                <NavigationDrawer />
                <h1 className="mr-auto text-sm font-medium lg:sr-only">{t(platform.title)}</h1>
                <WorkspaceTasks />
              </header>
            )}
            {validRoute && active && route ? (
              <Suspense fallback={<LoadingState />}>
                <EnvironmentShell environment={active} route={route}>
                  {topbar}
                </EnvironmentShell>
              </Suspense>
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
            {environments
              .filter((e) => canOpenSection('terminal', e) && (terminalHistory.includes(e.id) || route?.envId === e.id))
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
