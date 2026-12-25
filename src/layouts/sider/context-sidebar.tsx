import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { EnvironmentSwitcher } from '@/features/environments/ui/environment-switcher'
import { ENVIRONMENT_NAV, navigationDomain, PLATFORM_NAV } from '@/shared/lib/navigation'
import { useResourcePrefetch } from '@/layouts/sider/use-resource-prefetch'
import { cn } from '@/shared/lib/utils'
import { settingsPath, useSettingsSections } from '@/shared/lib/settings-sections'
import { APP_PATHS, environmentPath, parseEnvironmentPath } from '@/shared/lib/app-router'
import { canOpenSection } from '@/shared/lib/workspace-nav'
import { Button } from '@/shared/ui/button'

const domainTitles = {
  workspace: 'ui.nav.workspace',
  settings: 'ui.nav.settings',
  platform: 'ui.nav.platform',
} as const

interface ContextSidebarProps {
  onNavigate: (path: string) => void
  onClose?: () => void
}

export function ContextSidebar({ onNavigate, onClose }: ContextSidebarProps) {
  const { t } = useTranslation()
  const [location] = useLocation()
  const prefetch = useResourcePrefetch(location)
  const currentDomain = navigationDomain(location)
  const [lastContextDomain, setLastContextDomain] = useState<'workspace' | 'settings' | null>(
    currentDomain === 'platform' ? null : currentDomain
  )
  const route = parseEnvironmentPath(location)
  const { active } = useEnvironmentContext()
  const { sections, activeSection } = useSettingsSections()

  // Keep the outgoing panel in place while the sidebar slides out. Only the drawer lists global pages.
  const domain = currentDomain === 'platform' && !onClose ? lastContextDomain : currentDomain
  if (currentDomain !== 'platform' && currentDomain !== lastContextDomain) setLastContextDomain(currentDomain)
  if (!domain) return null

  const item = (path: string, label: string, Icon: LucideIcon, selected: boolean) => (
    <Button
      variant="ghost"
      key={path}
      title={label}
      aria-label={label}
      aria-current={selected ? 'page' : undefined}
      className={cn(
        'h-8 w-full justify-start gap-2.5 rounded-lg px-3 py-1 text-[13px] [&_svg]:size-4',
        selected
          ? 'bg-primary/10 font-medium text-primary hover:bg-primary/15 hover:text-primary dark:bg-primary/15 dark:hover:bg-primary/20'
          : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
      )}
      {...prefetch(path)}
      onClick={() => onNavigate(path)}
    >
      <Icon />
      <span className="truncate">{label}</span>
    </Button>
  )

  return (
    <div className="flex h-full w-[220px] min-w-0 flex-col border-r border-sidebar-border bg-sidebar">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-sidebar-border px-2">
        {domain === 'workspace' && active ? (
          <EnvironmentSwitcher variant="sidebar" onNavigate={onNavigate} />
        ) : (
          <span className="flex-1 truncate px-3 text-sm font-semibold">{t(domainTitles[domain])}</span>
        )}
        {onClose && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('ui.nav.closeMenu')}
            title={t('ui.nav.closeMenu')}
            onClick={onClose}
          >
            <X />
          </Button>
        )}
      </div>
      <div key={domain} className="motion-enter min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
        {domain === 'workspace' &&
          (active ? (
            ENVIRONMENT_NAV.map(({ title, items }) => (
              <div key={title} className="space-y-0.5">
                <h2 className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground">
                  {t(title)}
                </h2>
                {items.map(
                  ({ section, icon, title }) =>
                    canOpenSection(section, active) &&
                    item(environmentPath(active.id, section), t(title), icon, route?.section === section)
                )}
              </div>
            ))
          ) : (
            <div className="space-y-3 px-2 py-4 text-center text-xs text-muted-foreground">
              <p>{t('ui.env.empty')}</p>
              <Button size="sm" onClick={() => onNavigate(APP_PATHS.environments + '?new=1')}>
                <Plus />
                {t('ui.env.add')}
              </Button>
            </div>
          ))}
        {domain === 'platform' &&
          PLATFORM_NAV.map(({ path, icon, title }) => item(path, t(title), icon, location === path))}
        {domain === 'settings' &&
          sections.map(({ key, icon, titleKey }) =>
            item(settingsPath(key), t(titleKey), icon, activeSection.key === key)
          )}
      </div>
    </div>
  )
}
