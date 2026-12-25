import { CircleDot } from 'lucide-react'
import { ContainerIcon, ImageIcon, NetworkIcon, VolumeIcon } from '@/shared/lib/resource-icons'
import type { DockerEvent } from '@/types/app-bindings'

export const resources = {
  container: { icon: ContainerIcon, section: 'containers', labelKey: 'ui.events.filterContainer' },
  image: { icon: ImageIcon, section: 'images', labelKey: 'ui.events.filterImage' },
  network: { icon: NetworkIcon, section: 'networks', labelKey: 'ui.events.filterNetwork' },
  volume: { icon: VolumeIcon, section: 'volumes', labelKey: 'ui.events.filterVolume' },
  other: { icon: CircleDot, section: null, labelKey: 'ui.events.filterOther' },
} as const

export function eventGroup(type: string): keyof typeof resources {
  return Object.prototype.hasOwnProperty.call(resources, type) ? (type as keyof typeof resources) : 'other'
}

export function eventResource(event: DockerEvent) {
  const { icon, section } = resources[eventGroup(event.event_type)]
  const target =
    section === 'images' ? event.actor_image || event.actor_name || event.actor_id : event.actor_id || event.actor_name
  return { icon, section, target }
}
