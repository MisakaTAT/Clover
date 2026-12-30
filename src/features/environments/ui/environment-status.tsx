import { useTranslation } from 'react-i18next'
import { ToneBadge } from '@/shared/components/tone-badge'
import { getErrorMessage } from '@/shared/lib/errors'
import { environmentTypeTone, toneDotColor, toneText } from '@/shared/styles/variants'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { environmentTypeKey } from '@/features/environments/model/environment-display'
import type { Environment } from '@/features/environments/model/environment-schema'

export function EnvironmentStatus({ environment, compact = false }: { environment: Environment; compact?: boolean }) {
  const health = useEnvironmentContext().health.get(environment.id)
  const status = health?.status ?? 'checking'
  const { t } = useTranslation()
  const label = t(
    ({ online: 'ui.env.online', offline: 'ui.env.offline', checking: 'ui.env.checking' } as const)[status]
  )
  const tone = ({ checking: 'pending', online: 'success', offline: 'danger' } as const)[status]
  const reason = health?.error ? getErrorMessage(health.error) : undefined
  const title = reason ? label + ' · ' + reason : label
  if (!compact)
    return (
      <span className="inline-flex" title={reason}>
        <ToneBadge tone={tone} dot>
          {label}
        </ToneBadge>
        {reason && <span className="sr-only">{reason}</span>}
      </span>
    )
  return (
    <span title={title} className={`size-2 shrink-0 rounded-full ${toneDotColor({ tone })}`}>
      <span className="sr-only">{title}</span>
    </span>
  )
}

export function EnvironmentType({ environment }: { environment: Environment }) {
  const { t } = useTranslation()
  return (
    <span
      className={toneText({
        tone: environmentTypeTone[environment.connection.kind],
        className: 'shrink-0 text-2xs font-medium tracking-wider uppercase',
      })}
    >
      {t(environmentTypeKey(environment))}
    </span>
  )
}
