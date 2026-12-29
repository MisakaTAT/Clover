import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useLocation } from 'wouter'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { EnvironmentSwitcher } from '@/features/environments/ui/environment-switcher'
import { NavigationDrawer } from '@/layouts/sider/navigation-drawer'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { sectionTitle } from '@/shared/lib/navigation'
import { detailSource } from '@/shared/lib/workspace-nav'
import { WorkspaceTasks } from '@/layouts/topbar/workspace-tasks'
import { ForwardStatus, WorkspaceStatus } from '@/layouts/topbar/status-pills'
import { useSettingsSections } from '@/shared/lib/settings-sections'
import { environmentPath, parseEnvironmentPath, type EnvironmentRoute } from '@/shared/lib/app-router'
import { Tooltip } from '@/shared/components/tooltip'
import { Button } from '@/shared/ui/button'

interface BackTarget {
  path: string
  label: string
  replace?: boolean
}

function useWideLayout() {
  const [media] = useState(() => window.matchMedia?.('(min-width: 64rem)'))
  const [wideLayout, setWideLayout] = useState(media?.matches ?? true)
  useEffect(() => {
    if (!media) return
    const update = () => setWideLayout(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [media])
  return wideLayout
}

function Separator() {
  return (
    <span aria-hidden className="shrink-0 text-muted-foreground/50">
      /
    </span>
  )
}

function useBackTarget(route: EnvironmentRoute | null): BackTarget | null {
  const { t } = useTranslation()
  const params = usePageParams()
  if (!route) return null
  const isStackDetail = route.section === 'stacks' && Boolean(route.detailId)
  const isStackEditor = route.section === 'stacks' && Boolean(route.stackEditor)
  const isContainerDetail = route.section === 'containers' && Boolean(route.detailId)
  const isContainerEditor = route.section === 'containers' && Boolean(route.editor)

  if (isStackEditor) {
    return { path: environmentPath(route.envId, 'stacks'), label: t('ui.nav.stacks'), replace: true }
  }
  if (isContainerEditor) {
    const from = params.get('from') ?? ''
    const parsedFrom = parseEnvironmentPath(from)
    const canReturn =
      parsedFrom?.envId === route.envId && !parsedFrom.editor && ['images', 'containers'].includes(parsedFrom.section)
    return {
      path: canReturn ? from : environmentPath(route.envId, 'containers'),
      label: t((canReturn && sectionTitle(parsedFrom.section)) || 'ui.containers.title'),
      replace: true,
    }
  }
  if (isStackDetail || isContainerDetail) {
    const source = detailSource(route.envId, params, isStackDetail ? 'stack' : 'container')
    const label = t(
      (source && sectionTitle(source.section)) ?? (isStackDetail ? 'ui.nav.stacks' : 'ui.containers.title')
    )
    if (source) return { path: source.path, label }
    if (isContainerDetail) {
      const filters = new URLSearchParams(params)
      filters.delete('tab')
      filters.delete('from')
      return { path: environmentPath(route.envId, 'containers') + (filters.size ? '?' + filters : ''), label }
    }
    return { path: environmentPath(route.envId, 'stacks'), label }
  }
  if (route.detailId) {
    const source = detailSource(route.envId, params, 'resource')
    const fallbackTitle = sectionTitle(route.section)
    return {
      path: source?.path ?? environmentPath(route.envId, route.section),
      label: t((source && sectionTitle(source.section)) ?? fallbackTitle ?? 'ui.common.back'),
    }
  }
  return null
}

function WorkspaceBreadcrumbs({ route, backTarget }: { route: EnvironmentRoute; backTarget: BackTarget | null }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const title = sectionTitle(route.section)
  const label = title && t(title)

  if (!backTarget) return <h1 className="truncate font-semibold">{label}</h1>

  const isEditor = Boolean(route.editor || route.stackEditor)
  const tail = route.stackEditor
    ? t('ui.stacks.create')
    : route.editor
      ? route.editor.mode === 'recreate'
        ? t('ui.workbench.recreate')
        : route.editor.mode === 'duplicate'
          ? t('ui.workbench.duplicate')
          : t('ui.run.title')
      : route.detailId

  const backButton = (
    <button
      type="button"
      title={backTarget.label}
      className="cursor-pointer truncate text-muted-foreground hover:text-foreground hover:underline"
      onClick={() => navigate(backTarget.path, { replace: Boolean(backTarget.replace) })}
    >
      {label}
    </button>
  )

  return (
    <>
      {backTarget.label !== label ? (
        <Tooltip content={backTarget.label} side="bottom">
          {backButton}
        </Tooltip>
      ) : (
        backButton
      )}
      <Separator />
      <span className={isEditor ? 'truncate font-semibold' : 'max-w-1/2 truncate font-mono text-xs'} title={tail}>
        {tail}
      </span>
    </>
  )
}

function SettingsBreadcrumbs() {
  const { t } = useTranslation()
  const { activeSection } = useSettingsSections()
  return (
    <>
      <span className="truncate text-muted-foreground">{t('ui.nav.settings')}</span>
      <Separator />
      <h1 className="truncate font-semibold">{t(activeSection.titleKey)}</h1>
    </>
  )
}

export function Topbar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const [location, navigate] = useLocation()
  const { active } = useEnvironmentContext()
  const route = parseEnvironmentPath(location)
  const wideLayout = useWideLayout()
  const toggleLabel = t(collapsed ? 'ui.nav.expand' : 'ui.nav.collapse')
  const backTarget = useBackTarget(active ? route : null)
  const navBtnClass =
    'text-muted-foreground hover:text-foreground aria-expanded:text-muted-foreground aria-expanded:hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:hover:text-foreground'

  return (
    <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border bg-background px-4">
      <NavigationDrawer />
      {(wideLayout || backTarget) && (
        <div className="flex shrink-0 items-center gap-1.5">
          {wideLayout && (
            <Tooltip content={toggleLabel} side="bottom">
              <Button
                variant="secondary"
                size="icon-sm"
                aria-label={toggleLabel}
                aria-expanded={!collapsed}
                className={navBtnClass}
                onClick={onToggle}
              >
                {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
              </Button>
            </Tooltip>
          )}
          {backTarget && (
            <Tooltip content={backTarget.label} side="bottom">
              <Button
                variant="secondary"
                size="icon-sm"
                aria-label={t('ui.common.back')}
                className="text-muted-foreground hover:text-foreground"
                onClick={() => navigate(backTarget.path, { replace: Boolean(backTarget.replace) })}
              >
                <ArrowLeft aria-hidden />
              </Button>
            </Tooltip>
          )}
        </div>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-compact font-medium sm:gap-2.5">
        {route && active && (collapsed || !wideLayout) && (
          <>
            <EnvironmentSwitcher variant="topbar" />
            <Separator />
          </>
        )}
        {route && active ? <WorkspaceBreadcrumbs route={route} backTarget={backTarget} /> : <SettingsBreadcrumbs />}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {route && active && (
          <>
            <WorkspaceTasks />
            <WorkspaceStatus id={active.id} />
          </>
        )}
        <ForwardStatus />
      </div>
    </header>
  )
}
