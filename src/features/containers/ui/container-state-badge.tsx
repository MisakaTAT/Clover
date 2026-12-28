import { useTranslation } from 'react-i18next'
import { StatusLabel, ToneBadge } from '@/shared/components'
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
  if (plain) return <StatusLabel tone={tone}>{label}</StatusLabel>
  return (
    <ToneBadge tone={tone} dot>
      {label}
    </ToneBadge>
  )
}
