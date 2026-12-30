import type { DockerDiskDetails } from '@/types/app-bindings'

export const diskCategories = [
  {
    key: 'images',
    label: 'ui.workspace.tabImages',
    color: 'bg-chart-1',
    description: 'ui.images.pruneUnusedDesc',
    method: 'pruneUnusedImages',
  },
  {
    key: 'containers',
    label: 'ui.workspace.tabContainers',
    color: 'bg-chart-2',
    description: 'ui.containers.pruneDesc',
    method: 'pruneStoppedContainers',
  },
  {
    key: 'volumes',
    label: 'ui.workspace.tabVolumes',
    color: 'bg-chart-3',
    description: 'ui.volumes.pruneDesc',
    method: 'pruneUnusedVolumes',
  },
  {
    key: 'build_cache',
    label: 'ui.dashboard.cache',
    color: 'bg-chart-4',
    description: 'ui.images.pruneCacheDesc',
    method: 'pruneBuilderCache',
  },
] as const
export type DiskCategory = (typeof diskCategories)[number]['key']

export function cleanupPreview(details: DockerDiskDetails, key: DiskCategory) {
  const rows = details[key]
  const usage = details.usage[key]
  const candidates = rows.filter((item) => item.status === 'reclaimable')
  const incomplete =
    rows.length !== usage.count ||
    rows.some((item) => item.status === 'unknown') ||
    candidates.some((item) => item.size_bytes == null || (key === 'volumes' && !item.volume_target?.fingerprint))
  // Docker accounts for shared layers. Its volume total can include non-local volumes outside the prune scope.
  const bytes =
    key === 'volumes' ? candidates.reduce((sum, item) => sum + (item.size_bytes ?? 0), 0) : usage.reclaimable_bytes
  return { candidates, incomplete, bytes }
}

export function sameCandidates(before: DockerDiskDetails, after: DockerDiskDetails, keys: DiskCategory[]) {
  return keys.every((key) => {
    const original = cleanupPreview(before, key)
    const latest = cleanupPreview(after, key)
    if (original.incomplete || latest.incomplete || original.candidates.length !== latest.candidates.length)
      return false
    const previous = new Map(original.candidates.map((item) => [item.id, item.volume_target]))
    return latest.candidates.every((item) => {
      if (!previous.has(item.id)) return false
      if (key !== 'volumes') return true
      const target = previous.get(item.id)
      return (
        target?.fingerprint === item.volume_target?.fingerprint &&
        target?.connection_revision === item.volume_target?.connection_revision &&
        target?.name === item.volume_target?.name
      )
    })
  })
}
