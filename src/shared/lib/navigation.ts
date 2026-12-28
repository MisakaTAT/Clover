import {
  Activity,
  ArrowLeftRight,
  GitBranch,
  History,
  LayoutDashboard,
  Server,
  Settings2,
  ShieldCheck,
  Terminal,
  Timer,
  Workflow,
} from 'lucide-react'
import {
  ContainerIcon,
  ImageIcon,
  NetworkIcon,
  RegistryIcon,
  StackIcon,
  TemplateIcon,
  VolumeIcon,
} from '@/shared/lib/resource-icons'
import { APP_PATHS } from '@/shared/lib/app-router'

export const ENVIRONMENT_NAV = [
  { title: 'ui.nav.overview', items: [{ section: 'dashboard', icon: LayoutDashboard, title: 'ui.nav.dashboard' }] },
  {
    title: 'ui.nav.workloads',
    items: [
      { section: 'stacks', icon: StackIcon, title: 'ui.nav.stacks' },
      { section: 'containers', icon: ContainerIcon, title: 'ui.workspace.tabContainers' },
      { section: 'templates', icon: TemplateIcon, title: 'ui.nav.templates' },
    ],
  },
  {
    title: 'ui.nav.resources',
    items: [
      { section: 'images', icon: ImageIcon, title: 'ui.workspace.tabImages' },
      { section: 'volumes', icon: VolumeIcon, title: 'ui.workspace.tabVolumes' },
      { section: 'networks', icon: NetworkIcon, title: 'ui.workspace.tabNetworks' },
    ],
  },
  {
    title: 'ui.nav.operations',
    items: [
      { section: 'topology', icon: Workflow, title: 'ui.nav.topology' },
      { section: 'security', icon: ShieldCheck, title: 'ui.nav.security' },
      { section: 'events', icon: Activity, title: 'ui.workspace.tabEvents' },
      { section: 'terminal', icon: Terminal, title: 'ui.workspace.tabTerminal' },
      { section: 'engine', icon: Settings2, title: 'ui.nav.engine' },
    ],
  },
] as const

const workspaceItems = ENVIRONMENT_NAV.flatMap(({ items }) => [...items])

export function sectionTitle(section: string) {
  return workspaceItems.find((item) => item.section === section)?.title
}

export const PLATFORM_NAV = [
  { path: APP_PATHS.environments, icon: Server, title: 'ui.nav.environments' },
  { path: APP_PATHS.gitops, icon: GitBranch, title: 'ui.nav.gitops' },
  { path: APP_PATHS.registries, icon: RegistryIcon, title: 'ui.nav.registries' },
  { path: APP_PATHS.automation, icon: Timer, title: 'ui.nav.automation' },
  { path: APP_PATHS.portForward, icon: ArrowLeftRight, title: 'ui.nav.portForward' },
  { path: APP_PATHS.activity, icon: History, title: 'ui.nav.activity' },
] as const

export function navigationDomain(location: string) {
  if (location === APP_PATHS.settings) return 'settings'
  return location.startsWith('/env/') ? 'workspace' : 'platform'
}

export function hasContextSidebar(location: string): boolean {
  return navigationDomain(location) !== 'platform'
}
