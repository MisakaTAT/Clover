import { useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ArrowDownToLine, Moon, Plus, Server, Sun, type LucideIcon } from 'lucide-react'
import { ensureAllLanguages } from '@/app/i18n'
import { useIsLightMode, useTheme } from '@/app/theme'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { environmentTypeKey } from '@/features/environments/model/environment-display'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { APP_PATHS, containerEditorPath, environmentPath, stackEditorPath } from '@/shared/lib/app-router'
import { ENVIRONMENT_NAV, PLATFORM_NAV } from '@/shared/lib/navigation'
import { SETTINGS_SECTIONS, settingsPath } from '@/shared/lib/settings-sections'
import { canOpenSection, switchEnvironmentPath } from '@/shared/lib/workspace-nav'
import type { Command } from '@/features/command-palette/model/command'

const searchKeys = {
  container: 'ui.palette.search.aliases.container',
  dockerPs: 'ui.palette.search.aliases.dockerPs',
  image: 'ui.palette.search.aliases.image',
  stack: 'ui.palette.search.aliases.stack',
  compose: 'ui.palette.search.aliases.compose',
  volume: 'ui.palette.search.aliases.volume',
  network: 'ui.palette.search.aliases.network',
  ssh: 'ui.palette.search.aliases.ssh',
  shell: 'ui.palette.search.aliases.shell',
  appTemplates: 'ui.palette.search.aliases.appTemplates',
  registry: 'ui.palette.search.aliases.registry',
  cron: 'ui.palette.search.aliases.cron',
  scheduledTask: 'ui.palette.search.aliases.scheduledTask',
  alerts: 'ui.palette.search.aliases.alerts',
  open: 'ui.palette.search.keywords.open',
  switchEnvironment: 'ui.palette.search.keywords.switchEnvironment',
  runContainer: 'ui.palette.search.keywords.runContainer',
  pullImage: 'ui.palette.search.keywords.pullImage',
  createStack: 'ui.palette.search.keywords.createStack',
  createNetwork: 'ui.palette.search.keywords.createNetwork',
  createVolume: 'ui.palette.search.keywords.createVolume',
  addEnvironment: 'ui.palette.search.keywords.addEnvironment',
  forwardPort: 'ui.palette.search.keywords.forwardPort',
  addGitRepo: 'ui.palette.search.keywords.addGitRepo',
  addRegistry: 'ui.palette.search.keywords.addRegistry',
  addHostKey: 'ui.palette.search.keywords.addHostKey',
  theme: 'ui.palette.search.keywords.theme',
} as const

type SearchTermKey = (typeof searchKeys)[keyof typeof searchKeys]
const SEARCH_LANGUAGES = ['en', 'zh-CN', 'ja'] as const

function searchTerms(t: TFunction, key: SearchTermKey) {
  return SEARCH_LANGUAGES.map((lng) => t(key, { lng })).join(' ')
}

const pageAliases: Record<string, readonly SearchTermKey[]> = {
  containers: [searchKeys.container, searchKeys.dockerPs],
  images: [searchKeys.image],
  stacks: [searchKeys.stack, searchKeys.compose],
  volumes: [searchKeys.volume],
  networks: [searchKeys.network],
  terminal: [searchKeys.ssh, searchKeys.shell],
  templates: [searchKeys.appTemplates],
  registries: [searchKeys.registry],
  automation: [searchKeys.cron, searchKeys.scheduledTask, searchKeys.alerts],
}

const workspaceActions = [
  ['containers', 'ui.containers.run', searchKeys.runContainer],
  ['images', 'ui.images.pull', searchKeys.pullImage],
  ['stacks', 'ui.stacks.create', searchKeys.createStack],
  ['networks', 'ui.networks.createTitle', searchKeys.createNetwork],
  ['volumes', 'ui.volumes.createTitle', searchKeys.createVolume],
] as const

export function useCommands(): Command[] {
  const { t } = useTranslation()
  const [, setLocalesReady] = useState(false)
  useEffect(() => {
    let active = true
    void ensureAllLanguages().then(() => {
      if (active) setLocalesReady(true)
    })
    return () => {
      active = false
    }
  }, [])
  const [location, navigate] = useLocation()
  const params = usePageParams()
  const { active, environments } = useEnvironmentContext()
  const { setTheme } = useTheme()
  const light = useIsLightMode()
  const commands: Command[] = []
  type Label =
    | (typeof PLATFORM_NAV)[number]['title']
    | (typeof ENVIRONMENT_NAV)[number]['items'][number]['title']
    | (typeof SETTINGS_SECTIONS)[number]['titleKey']
    | 'ui.nav.settings'
  const page = (id: string, path: string, key: Label, icon: LucideIcon, context?: string) => {
    commands.push({
      id: 'open:' + id,
      kind: 'navigation',
      icon,
      context,
      title: t('ui.palette.open', {
        page: key.startsWith('ui.settings.nav.') ? t('ui.nav.settings') + ' / ' + t(key) : t(key),
      }),
      aliases: [
        t(key),
        ...SEARCH_LANGUAGES.map((lng) => t(key, { lng })),
        ...(pageAliases[id] ?? []).map((alias) => searchTerms(t, alias)),
      ],
      keywords: [
        id,
        searchTerms(t, searchKeys.open),
        t('ui.palette.open', { lng: 'zh-CN', page: t(key, { lng: 'zh-CN' }) }),
      ].join(' '),
      execute: () => navigate(path),
    })
  }
  for (const { path, title, icon } of PLATFORM_NAV) page(path.slice(1), path, title, icon)
  if (active) {
    for (const { items } of ENVIRONMENT_NAV) {
      for (const { section, title, icon } of items) {
        if (canOpenSection(section, active))
          page(section, environmentPath(active.id, section), title, icon, active.name)
      }
    }
  }
  for (const { key, titleKey, icon } of SETTINGS_SECTIONS) {
    page('settings ' + key, settingsPath(key), key === 'general' ? 'ui.nav.settings' : titleKey, icon)
  }
  for (const env of environments) {
    const current = env.id === active?.id
    commands.push({
      id: 'environment:' + env.id,
      kind: 'environment',
      title: env.name,
      icon: Server,
      context: current ? t('ui.env.current') : t(environmentTypeKey(env)),
      keywords: [searchTerms(t, searchKeys.switchEnvironment), env.group_name, ...env.tags].join(' '),
      execute: () => navigate(switchEnvironmentPath(location, env)),
    })
  }
  type ActionLabel =
    | (typeof workspaceActions)[number][1]
    | 'ui.env.add'
    | 'ui.portForward.create'
    | 'ui.palette.addGitRepo'
    | 'ui.palette.addRegistry'
    | 'ui.hostKeys.addTitle'
  const create = (id: string, path: string, key: ActionLabel, keywords: SearchTermKey, context?: string) => {
    commands.push({
      id: 'new:' + id,
      kind: 'action',
      title: t(key),
      aliases: [t(key, { lng: 'en' }), t(key, { lng: 'zh-CN' })],
      keywords: searchTerms(t, keywords),
      context,
      icon: id === 'images' ? ArrowDownToLine : Plus,
      execute: () => {
        if (id === 'containers' && active) {
          navigate(containerEditorPath(active.id, { mode: 'create' }))
          return
        }
        if (id === 'stacks' && active) {
          navigate(stackEditorPath(active.id))
          return
        }
        const [pathname, search] = path.split('?')
        const target = new URLSearchParams(search)
        const samePage = pathname === location && target.get('tab') === params.get('tab')
        const next = samePage ? new URLSearchParams(params) : target
        next.set('new', '1')
        navigate(pathname + '?' + next, { replace: samePage })
      },
    })
  }
  create('environment', APP_PATHS.environments, 'ui.env.add', searchKeys.addEnvironment)
  if (active) {
    for (const [section, key, keywords] of workspaceActions) {
      if (section === 'stacks' && !active.capabilities.host_shell) continue
      if (canOpenSection(section, active))
        create(section, environmentPath(active.id, section), key, keywords, active.name)
    }
  }
  if (environments.some((env) => env.capabilities.port_forward))
    create('forward', APP_PATHS.portForward, 'ui.portForward.create', searchKeys.forwardPort)
  create('gitops', APP_PATHS.gitops, 'ui.palette.addGitRepo', searchKeys.addGitRepo)
  create('registry', APP_PATHS.registries, 'ui.palette.addRegistry', searchKeys.addRegistry)
  create('host-key', settingsPath('ssh-security'), 'ui.hostKeys.addTitle', searchKeys.addHostKey)
  commands.push({
    id: 'theme',
    kind: 'action',
    icon: light ? Moon : Sun,
    title: t(light ? 'ui.palette.themeDark' : 'ui.palette.themeLight'),
    keywords: searchTerms(t, searchKeys.theme),
    execute: () => setTheme(light ? 'dark' : 'light'),
  })
  return commands
}
