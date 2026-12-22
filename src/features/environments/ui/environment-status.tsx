import { useTranslation } from 'react-i18next'
import { EnvironmentHealthBadge } from '@/features/environments/ui/environment-health-badge'
import { environmentTypeTone, toneText } from '@/shared/styles/variants'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { environmentTypeKey, type Environment } from '@/features/environments/model/environment-schema'

export function EnvironmentStatus({
  environment,
  compact = false,
  plain = false,
}: {
  environment: Environment
  compact?: boolean
  plain?: boolean
}) {
  const health = useEnvironmentContext().health.get(environment.id)
  return <EnvironmentHealthBadge status={health?.status ?? 'checking'} compact={compact} plain={plain} />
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
