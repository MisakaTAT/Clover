import { HeartCrack, HeartPulse, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { parseContainerHealth, type ContainerHealth } from '@/features/containers/lib/container-state'
import { StatusLabel, ToneBadge } from '@/shared/components'
import { MISSING_VALUE } from '@/shared/lib/format'
import type { BadgeTone } from '@/shared/styles/variants'

const TONE_BY_STATE: Record<string, BadgeTone> = {
  running: 'success',
  exited: 'muted',
  dead: 'danger',
  paused: 'warning',
  restarting: 'pending',
  removing: 'pending',
  created: 'info',
}

type StateLabelKey =
  `ui.containers.state${'Created' | 'Running' | 'Paused' | 'Restarting' | 'Removing' | 'Exited' | 'Dead'}`

const LABEL_KEY_BY_STATE: Record<string, StateLabelKey> = {
  created: 'ui.containers.stateCreated',
  running: 'ui.containers.stateRunning',
  paused: 'ui.containers.statePaused',
  restarting: 'ui.containers.stateRestarting',
  removing: 'ui.containers.stateRemoving',
  exited: 'ui.containers.stateExited',
  dead: 'ui.containers.stateDead',
}

function isNonZeroExit(status?: string) {
  return Boolean(status && /^Exited \((?!0\))\d+\)/i.test(status.trim()))
}

export function ContainerStateBadge({
  state,
  status,
  plain = false,
}: {
  state: string
  status?: string
  plain?: boolean
}) {
  const { t } = useTranslation()
  const s = state.toLowerCase().trim()
  const tone: BadgeTone = s === 'exited' && isNonZeroExit(status) ? 'danger' : (TONE_BY_STATE[s] ?? 'muted')
  const labelKey = LABEL_KEY_BY_STATE[s]
  const label = labelKey ? t(labelKey) : state
  const content = plain ? (
    <StatusLabel tone={tone}>{label}</StatusLabel>
  ) : (
    <ToneBadge tone={tone} dot>
      {label}
    </ToneBadge>
  )
  return status ? (
    <span className="inline-flex items-center" title={status}>
      {content}
    </span>
  ) : (
    content
  )
}

const HEALTH_META: Record<
  Exclude<ContainerHealth, 'none'>,
  { label: 'ui.containers.healthy' | 'ui.containers.unhealthy' | 'ui.containers.healthStarting'; className: string }
> = {
  healthy: { label: 'ui.containers.healthy', className: 'text-success-foreground' },
  unhealthy: { label: 'ui.containers.unhealthy', className: 'text-destructive' },
  starting: { label: 'ui.containers.healthStarting', className: 'text-warning-foreground' },
}

export function ContainerHealthBadge({ value, title }: { value?: string | null; title?: string }) {
  const { t } = useTranslation()
  const health = parseContainerHealth(value)
  if (health === 'none') return MISSING_VALUE
  const { label, className } = HEALTH_META[health]
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs ${className}`} title={title || undefined}>
      {health === 'healthy' && <HeartPulse className="size-3.5 shrink-0" aria-hidden />}
      {health === 'unhealthy' && <HeartCrack className="size-3.5 shrink-0" aria-hidden />}
      {health === 'starting' && <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />}
      <span className="truncate">{t(label)}</span>
    </span>
  )
}
