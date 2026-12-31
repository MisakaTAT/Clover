import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ArrowUp, LayoutGrid, Moon, Settings, Sun, type LucideIcon } from 'lucide-react'
import { siGithub } from 'simple-icons'
import { useTheme, useIsLightMode, runThemeTransition } from '@/app/theme'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { navigationDomain, PLATFORM_NAV } from '@/shared/lib/navigation'
import { APP_PATHS, environmentPath } from '@/shared/lib/app-router'
import { REPOSITORY_URL } from '@/shared/lib/app-info'
import { cn } from '@/shared/lib/utils'
import { openExternalUrl } from '@/shared/lib/errors'
import { CommandPaletteButton } from '@/features/command-palette/ui/command-palette-button'
import { useUpdateBadge } from '@/app/app-updater'
import { Tooltip } from '@/shared/components/tooltip'
import { Button } from '@/shared/ui/button'

interface RailButtonProps {
  icon: LucideIcon
  label: string
  updateHint?: string
  current?: 'true' | 'page'
  onClick: () => void
}

function RailButton({ icon: Icon, label, current, updateHint, onClick }: RailButtonProps) {
  return (
    <div className="relative flex w-full justify-center">
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-1.5 left-0 w-0.5 rounded-r-full bg-primary motion-safe:transition-[scale,opacity]',
          !current && 'scale-y-50 opacity-0'
        )}
      />
      <Tooltip content={updateHint ?? label} side="right">
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label={label}
          aria-current={current}
          className={cn(
            'relative hover:bg-rail-accent hover:text-rail-accent-foreground',
            current && 'bg-primary/10 text-primary'
          )}
          onClick={onClick}
        >
          <Icon className="size-[18px]" />
          {updateHint && (
            <span
              aria-hidden
              className="pointer-events-none absolute -top-px -right-px grid size-[13px] place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-rail"
            >
              <ArrowUp className="size-2.5" strokeWidth={2.8} />
            </span>
          )}
        </Button>
      </Tooltip>
    </div>
  )
}

export function DomainRail({
  onNavigate,
  onToggleSidebar,
  onClose,
}: {
  onNavigate: (path: string) => void
  onToggleSidebar?: () => void
  onClose?: () => void
}) {
  const { t } = useTranslation()
  const updateVersion = useUpdateBadge()
  const [location] = useLocation()
  const domain = navigationDomain(location)
  const { active } = useEnvironmentContext()
  const home = active ? environmentPath(active.id) : APP_PATHS.environments
  const { setTheme } = useTheme()
  const light = useIsLightMode()
  const themeLabel = t(light ? 'ui.nav.switchToDark' : 'ui.nav.switchToLight')
  const toggleTheme = (e: MouseEvent<HTMLButtonElement>) => {
    runThemeTransition(e.currentTarget, () => setTheme(light ? 'dark' : 'light'))
  }
  const handleWorkspaceClick = () => {
    if (domain === 'workspace') {
      if (onToggleSidebar) onToggleSidebar()
      else onClose?.()
      return
    }
    onNavigate(home)
  }
  return (
    <div className="flex w-[52px] shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-rail-border bg-rail pt-3 pb-2 text-rail-foreground">
      <RailButton
        icon={LayoutGrid}
        label={t('ui.nav.workspace')}
        current={domain === 'workspace' ? 'true' : undefined}
        onClick={handleWorkspaceClick}
      />
      {PLATFORM_NAV.map(({ path, icon, title }) => (
        <RailButton
          key={path}
          icon={icon}
          label={t(title)}
          current={location === path ? 'page' : undefined}
          onClick={() => onNavigate(path)}
        />
      ))}
      <div className="mt-auto flex w-full flex-col items-center gap-1 pt-3">
        <CommandPaletteButton onClose={onClose} />
        <Tooltip content={themeLabel} side="right">
          <Button variant="ghost" size="icon" aria-label={themeLabel} onClick={toggleTheme}>
            {light ? <Moon /> : <Sun />}
          </Button>
        </Tooltip>
        <Tooltip content={t('ui.nav.github')} side="right">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('ui.nav.github')}
            onClick={() => void openExternalUrl(REPOSITORY_URL)}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d={siGithub.path} />
            </svg>
          </Button>
        </Tooltip>
        <RailButton
          icon={Settings}
          label={t('ui.nav.settings')}
          updateHint={
            updateVersion ? t('ui.settings.general.update.availableDesc', { version: updateVersion }) : undefined
          }
          current={domain === 'settings' ? 'true' : undefined}
          onClick={() => onNavigate(APP_PATHS.settings)}
        />
      </div>
    </div>
  )
}
