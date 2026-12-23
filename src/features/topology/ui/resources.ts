import { Box, Database, Layers3, Network } from 'lucide-react'
export const resources = {
  stack: ['stacks', 'ui.nav.stacks', Layers3, 'var(--chart-2)'],
  container: ['containers', 'ui.workspace.tabContainers', Box, 'var(--chart-3)'],
  network: ['networks', 'ui.workspace.tabNetworks', Network, 'var(--chart-1)'],
  volume: ['volumes', 'ui.workspace.tabVolumes', Database, 'var(--chart-4)'],
} as const
