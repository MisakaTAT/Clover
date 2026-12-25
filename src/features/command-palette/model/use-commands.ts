import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { ArrowDownToLine, Moon, Plus, Server, Sun, type LucideIcon } from 'lucide-react'
import { useIsLightMode, useTheme } from '@/app/theme'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { environmentTypeKey } from '@/features/environments/model/environment-schema'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { APP_PATHS, containerEditorPath, environmentPath } from '@/shared/lib/app-router'
import { ENVIRONMENT_NAV, PLATFORM_NAV } from '@/shared/lib/navigation'
import { SETTINGS_SECTIONS, settingsPath } from '@/shared/lib/settings-sections'
import { canOpenSection, switchEnvironmentPath } from '@/shared/lib/workspace-nav'
import type { Command } from '@/features/command-palette/model/command'

const pageAliases: Record<string, string[]> = {
  containers: ['container', 'docker ps'],
  images: ['image'],
  stacks: ['stack', 'compose'],
  volumes: ['volume'],
  networks: ['network'],
  terminal: ['ssh', 'shell'],
  templates: ['app store', '应用商店'],
  registries: ['registry'],
  automation: ['cron', '定时任务', '告警'],
}

const workspaceActions = [
  ['containers', 'ui.containers.run', 'run create container 创建容器'],
  ['images', 'ui.images.pull', 'pull image 拉取镜像'],
  ['stacks', 'ui.stacks.create', 'create stack compose 创建应用栈'],
  ['networks', 'ui.networks.createTitle', 'create network 创建网络'],
  ['volumes', 'ui.volumes.createTitle', 'create volume 创建存储卷'],
] as const

export function useCommands(): Command[] {
  const { t } = useTranslation()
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
      aliases: [t(key), t(key, { lng: 'en' }), t(key, { lng: 'zh-CN' }), ...(pageAliases[id] ?? [])],
      keywords: [id, 'open', '打开', t('ui.palette.open', { lng: 'zh-CN', page: t(key, { lng: 'zh-CN' }) })].join(' '),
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
      keywords: ['switch environment 切换环境', env.group_name, ...env.tags].join(' '),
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
  const create = (id: string, path: string, key: ActionLabel, keywords: string, context?: string) => {
    commands.push({
      id: 'new:' + id,
      kind: 'action',
      title: t(key),
      aliases: [t(key, { lng: 'en' }), t(key, { lng: 'zh-CN' })],
      keywords,
      context,
      icon: id === 'images' ? ArrowDownToLine : Plus,
      execute: () => {
        if (id === 'containers' && active) {
          navigate(containerEditorPath(active.id, { mode: 'create' }))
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
  create('environment', APP_PATHS.environments, 'ui.env.add', 'add environment 添加环境')
  if (active) {
    for (const [section, key, keywords] of workspaceActions) {
      if (canOpenSection(section, active))
        create(section, environmentPath(active.id, section), key, keywords, active.name)
    }
  }
  if (environments.some((env) => env.capabilities.port_forward))
    create('forward', APP_PATHS.portForward, 'ui.portForward.create', 'port forward 创建端口转发')
  create('gitops', APP_PATHS.gitops, 'ui.palette.addGitRepo', 'gitops add repository 添加仓库')
  create('registry', APP_PATHS.registries, 'ui.palette.addRegistry', 'registry add docker 添加镜像仓库')
  create('host-key', settingsPath('ssh-security'), 'ui.hostKeys.addTitle', 'ssh add host key 添加指纹')
  commands.push({
    id: 'theme',
    kind: 'action',
    icon: light ? Moon : Sun,
    title: t(light ? 'ui.palette.themeDark' : 'ui.palette.themeLight'),
    keywords: 'theme dark light 主题 深色 浅色',
    execute: () => setTheme(light ? 'dark' : 'light'),
  })
  return commands
}
