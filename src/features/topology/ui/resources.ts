import { ContainerIcon, NetworkIcon, StackIcon, VolumeIcon } from '@/shared/lib/resource-icons'
export const resources = {
  stack: ['stacks', 'ui.nav.stacks', StackIcon, 'var(--chart-2)'],
  container: ['containers', 'ui.workspace.tabContainers', ContainerIcon, 'var(--chart-3)'],
  network: ['networks', 'ui.workspace.tabNetworks', NetworkIcon, 'var(--chart-1)'],
  volume: ['volumes', 'ui.workspace.tabVolumes', VolumeIcon, 'var(--chart-4)'],
} as const
