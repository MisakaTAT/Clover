import { useTranslation } from 'react-i18next'
import { ToneBadge } from '@/shared/components/tone-badge'
import { environmentTypeTone, toneDotColor, toneText } from '@/shared/styles/variants'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { environmentTypeKey, type Environment } from '@/features/environments/model/environment-schema'

export function EnvironmentStatus({ environment, compact = false }: { environment: Environment; compact?: boolean }) {
  const health = useEnvironmentContext().health.get(environment.id)
  const status = health?.status ?? 'checking'
  const { t } = useTranslation()
  const label = t(
    ({ online: 'ui.env.online', offline: 'ui.env.offline', checking: 'ui.env.checking' } as const)[status]
  )
  const tone = ({ checking: 'pending', online: 'success', offline: 'danger' } as const)[status]
  if (!compact)
    return (
      <ToneBadge tone={tone} dot>
        {label}
      </ToneBadge>
    )
  return (
    <span title={label} className={`size-2 shrink-0 rounded-full ${toneDotColor({ tone })}`}>
      <span className="sr-only">{label}</span>
    </span>
  )
}

export function EnvironmentType({ environment }: { environment: Environment }) {
  const { t } = useTranslation()
  return (
    <span
      className={toneText({
        tone: environmentTypeTone[environment.connection.kind],
        className: 'shrink-0 font-mono text-[11px] font-medium tracking-wider uppercase',
      })}
    >
      {t(environmentTypeKey(environment))}
    </span>
  )
}
