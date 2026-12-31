import { z } from '@/shared/lib/zod'
import i18n from '@/app/i18n'
import { translateErrorCode } from '@/shared/lib/errors'

export function jobResult(status: string | null | undefined) {
  switch (status) {
    case 'partial':
      return { state: 'partial', label: 'ui.tasks.partial', level: 'warning' } as const
    case 'skipped':
      return { state: 'skipped', label: 'ui.tasks.skippedStatus', level: 'neutral' } as const
    case 'error':
      return { state: 'failed', label: 'ui.automation.failed', level: 'error' } as const
    default:
      return { state: 'completed', label: 'ui.automation.ok', level: 'success' } as const
  }
}

const stepLabels = {
  containers: 'ui.workspace.tabContainers',
  networks: 'ui.workspace.tabNetworks',
  images: 'ui.workspace.tabImages',
  build_cache: 'ui.dashboard.cache',
} as const

const batch = z.object({
  total: z.number(),
  failed: z.number(),
  errors: z.array(z.tuple([z.string(), z.string()])),
  omitted: z.number(),
})
const report = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('activity_cleanup'), deleted: z.number() }),
  batch.extend({ kind: z.literal('git_sync'), deployed: z.number() }),
  batch.extend({
    kind: z.literal('image_update_check'),
    updates: z.number(),
    current: z.number(),
    skipped: z.number(),
    available: z.array(z.string()),
  }),
  batch.extend({
    kind: z.literal('docker_prune'),
    done: z.record(z.string(), z.object({ deleted_count: z.number(), reclaimed: z.string() })),
  }),
])

// Keep old text summaries and standalone error codes readable after upgrading.
export function jobOutput(output: string, status: string | null | undefined) {
  if (!output.startsWith('{')) return status === 'error' ? translateErrorCode(output) : output
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    return output
  }
  const result = report.safeParse(parsed)
  if (!result.success) return output
  const data = result.data
  const t = i18n.t.bind(i18n)
  if (data.kind === 'activity_cleanup') return t('ui.tasks.removed', { total: data.deleted })
  const lines: string[] = []
  if (data.kind === 'image_update_check') {
    const { total, updates, current, skipped, failed } = data
    lines.push(t('ui.automation.imageSummary', { total, updates, current, skipped, failed }))
    if (data.available.length) lines.push('', t('ui.images.checkUpdates'), ...data.available)
  } else if (data.kind === 'git_sync') {
    lines.push(
      t('ui.automation.gitSummary', {
        total: data.total,
        synced: data.total - data.failed,
        deployed: data.deployed,
        failed: data.failed,
      })
    )
  } else {
    lines.push(t('ui.workbench.results', { ok: data.total - data.failed, total: data.total }))
    for (const [step, result] of Object.entries(data.done)) {
      const name = t(stepLabels[step as keyof typeof stepLabels])
      lines.push(name + ' · ' + t('ui.images.pruned', { count: String(result.deleted_count), size: result.reclaimed }))
    }
  }
  if (data.errors.length) lines.push('', t('ui.automation.failed'))
  for (const [item, code] of data.errors) {
    const name = data.kind === 'docker_prune' ? t(stepLabels[item as keyof typeof stepLabels]) : item
    lines.push([name, translateErrorCode(code)].filter(Boolean).join(' · '))
  }
  if (data.omitted) lines.push(t('ui.automation.omitted', { total: data.omitted }))
  return lines.join('\n')
}
