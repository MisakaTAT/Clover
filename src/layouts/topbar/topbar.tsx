import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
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

function WorkspaceBreadcrumbs({ route }: { route: EnvironmentRoute }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const params = usePageParams()
  const title = sectionTitle(route.section)
  const label = title && t(title)
  const isStackDetail = route.section === 'stacks' && Boolean(route.detailId)
  const isStackEditor = route.section === 'stacks' && Boolean(route.stackEditor)
  const isContainerDetail = route.section === 'containers' && Boolean(route.detailId)
  const isContainerEditor = route.section === 'containers' && Boolean(route.editor)

  if (isStackDetail || isStackEditor || isContainerDetail || isContainerEditor) {
    let backPath: string
    let backLabel: string
    let replace = false
    if (isStackEditor) {
      backPath = environmentPath(route.envId, 'stacks')
      backLabel = t('ui.nav.stacks')
      replace = true
    } else if (isContainerEditor) {
      const from = params.get('from') ?? ''
      const parsedFrom = parseEnvironmentPath(from)
      const canReturn =
        parsedFrom?.envId === route.envId && !parsedFrom.editor && ['images', 'containers'].includes(parsedFrom.section)
      backPath = canReturn ? from : environmentPath(route.envId, 'containers')
      backLabel = t((canReturn && sectionTitle(parsedFrom.section)) || 'ui.containers.title')
      replace = true
    } else {
      const source = detailSource(route.envId, params, isStackDetail ? 'stack' : 'container')
      backLabel = t(
        (source && sectionTitle(source.section)) ?? (isStackDetail ? 'ui.nav.stacks' : 'ui.containers.title')
      )
      if (source) {
        backPath = source.path
      } else if (isContainerDetail) {
        const filters = new URLSearchParams(params)
        filters.delete('tab')
        filters.delete('from')
        backPath = environmentPath(route.envId, 'containers') + (filters.size ? '?' + filters : '')
      } else {
        backPath = environmentPath(route.envId, 'stacks')
      }
    }

    const tail = isStackEditor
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
        title={backLabel}
        className="cursor-pointer truncate text-muted-foreground hover:text-foreground hover:underline"
        onClick={() => navigate(backPath, { replace })}
      >
        {label}
      </button>
    )

    return (
      <>
        {backLabel !== label ? (
          <Tooltip content={backLabel} side="bottom">
            {backButton}
          </Tooltip>
        ) : (
          backButton
        )}
        <Separator />
        <span
          className={route.editor || isStackEditor ? 'truncate font-semibold' : 'max-w-1/2 truncate font-mono text-xs'}
          title={tail}
        >
          {tail}
        </span>
      </>
    )
  }

  if (!route.detailId) return <h1 className="truncate font-semibold">{label}</h1>
  return (
    <>
      <button
        type="button"
        title={label}
        className="truncate text-muted-foreground hover:text-foreground hover:underline"
        onClick={() => navigate(environmentPath(route.envId, route.section))}
      >
        {label}
      </button>
      <Separator />
      <span className="max-w-1/2 truncate font-mono text-xs" title={route.detailId}>
        {route.detailId}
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
  const [location] = useLocation()
  const { active } = useEnvironmentContext()
  const route = parseEnvironmentPath(location)
  const wideLayout = useWideLayout()
  const toggleLabel = t(collapsed ? 'ui.nav.expand' : 'ui.nav.collapse')
  return (
    <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border bg-background px-4">
      <NavigationDrawer />
      {wideLayout && (
        <Tooltip content={toggleLabel} side="bottom">
          <Button
            variant="secondary"
            size="icon-sm"
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            className="text-muted-foreground hover:text-foreground aria-expanded:text-muted-foreground aria-expanded:hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:hover:text-foreground"
            onClick={onToggle}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </Tooltip>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-compact font-medium sm:gap-2.5">
        {route && active && (collapsed || !wideLayout) && (
          <>
            <EnvironmentSwitcher variant="topbar" />
            <Separator />
          </>
        )}
        {route && active ? <WorkspaceBreadcrumbs route={route} /> : <SettingsBreadcrumbs />}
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
