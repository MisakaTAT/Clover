import { useTranslation } from 'react-i18next'
import type { EnvironmentHealth } from '@/features/environments/api/use-environments'
import { ToneBadge } from '@/shared/components/tone-badge'
import { toneDotColor, toneText } from '@/shared/styles/variants'

export function EnvironmentHealthBadge({
  status,
  compact,
  plain,
}: {
  status: EnvironmentHealth['status']
  compact?: boolean
  plain?: boolean
}) {
  const { t } = useTranslation()
  const label = t(
    ({ online: 'ui.env.online', offline: 'ui.env.offline', checking: 'ui.env.checking' } as const)[status]
  )
  const tone = ({ checking: 'pending', online: 'success', offline: 'danger' } as const)[status]
  if (plain) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs">
        <span className={`size-1.5 shrink-0 rounded-full ${toneDotColor({ tone })}`} aria-hidden="true" />
        <span className={toneText({ tone, className: 'font-normal' })}>{label}</span>
      </span>
    )
  }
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
