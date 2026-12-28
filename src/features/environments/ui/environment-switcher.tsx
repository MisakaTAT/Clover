import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { Check, ChevronsUpDown, Plus, Settings2, Terminal } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { SearchInput } from '@/shared/components/search-input'
import { Button } from '@/shared/ui/button'
import { APP_PATHS } from '@/shared/lib/app-router'
import { cn } from '@/shared/lib/utils'
import { switchEnvironmentPath } from '@/shared/lib/workspace-nav'
import { prefetchEnvironmentHealth } from '@/features/environments/api/use-environments'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import type { Environment } from '@/features/environments/model/environment-schema'
import { EnvironmentStatus, EnvironmentType } from '@/features/environments/ui/environment-status'
import { HostOsIcon } from '@/features/environments/ui/host-os-icon'
import type { ActiveTerminalPhase } from '@/features/terminal/ui/use-terminal-session'

function TerminalStatus({ phase }: { phase?: ActiveTerminalPhase }) {
  const { t } = useTranslation()
  if (!phase) return null
  const label = t(phase === 'connected' ? 'ui.terminal.connected' : 'ui.terminal.connectingRemote')
  return (
    <span className={phase === 'connected' ? 'shrink-0 text-primary' : 'shrink-0 text-muted-foreground'} title={label}>
      <Terminal className="size-3.5" />
      <span className="sr-only">{label}</span>
    </span>
  )
}

interface EnvironmentSwitcherProps {
  variant?: 'sidebar' | 'topbar'
  onNavigate?: (path: string) => void
}

export function EnvironmentSwitcher({ variant = 'sidebar', onNavigate }: EnvironmentSwitcherProps) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [location, navigate] = useLocation()
  const { environments, active, health, terminalSessions } = useEnvironmentContext()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  if (!active) return null
  const topbar = variant === 'topbar'
  const groups = new Map<string, Environment[]>()
  const filter = search.trim().toLowerCase()
  for (const env of open ? environments : []) {
    if (!env.name.toLowerCase().includes(filter)) continue
    const group = env.group_name || t('ui.env.ungrouped')
    const members = groups.get(group)
    if (members) members.push(env)
    else groups.set(group, [env])
  }
  const go = (path: string) => {
    setOpen(false)
    setSearch('')
    const goTo = onNavigate ?? navigate
    goTo(path)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setSearch('')
        setOpen(value)
        if (value) {
          for (const env of environments) {
            if (env.id !== active.id) prefetchEnvironmentHealth(client, env.id)
          }
        }
      }}
    >
      <PopoverTrigger
        title={active.name}
        aria-label={active.name}
        className={cn(
          'flex min-w-0 items-center text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring',
          topbar
            ? 'h-7 max-w-1/2 shrink-0 gap-1.5 rounded-md px-1 hover:bg-muted sm:max-w-44'
            : 'h-8 w-full flex-1 gap-2 rounded-md px-3 hover:bg-sidebar-accent/70'
        )}
      >
        <EnvironmentStatus environment={active} compact />
        <span
          className={cn(
            'truncate',
            !topbar && 'flex-1 text-compact font-semibold tracking-tight text-sidebar-foreground'
          )}
        >
          {active.name}
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground/70" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-1rem)] gap-2 p-2">
        <SearchInput autoFocus value={search} onChange={setSearch} placeholder={t('ui.env.search')} />
        <div className="max-h-[50vh] overflow-y-auto">
          {!groups.size && (
            <p className="p-3 text-center text-xs text-muted-foreground">
              {environments.length ? t('ui.common.noMatch') : t('ui.env.empty')}
            </p>
          )}
          {[...groups].map(([name, items]) => (
            <div key={name}>
              <h3 className="truncate px-2 py-1.5 text-xs text-muted-foreground">{name}</h3>
              {items.map((env) => (
                <button
                  key={env.id}
                  className="flex w-full items-center gap-2 rounded-md p-2 hover:bg-muted"
                  onClick={() => go(switchEnvironmentPath(location, env))}
                >
                  <EnvironmentStatus environment={env} compact />
                  <HostOsIcon
                    os={health.get(env.id)?.hostOs ?? env.host_os}
                    connectionKind={env.connection.kind}
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate text-left">{env.name}</span>
                  <TerminalStatus phase={terminalSessions?.get(env.id)} />
                  <EnvironmentType environment={env} />
                  <span className="size-4">{env.id === active.id && <Check className="size-4 text-primary" />}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="border-t pt-1">
          <Button
            variant="ghost"
            className="w-full justify-start"
            onClick={() => go(APP_PATHS.environments + '?new=1')}
          >
            <Plus />
            {t('ui.env.add')}
          </Button>
          <Button variant="ghost" className="w-full justify-start" onClick={() => go(APP_PATHS.environments)}>
            <Settings2 />
            {t('ui.env.manage')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
