import { useTranslation } from 'react-i18next'
import { statusLabels } from '@/features/gitops/model/sync-status'
import { ToneBadge } from '@/shared/components/tone-badge'
import type { GitStackBinding } from '@/types/app-bindings'

export function GitStackStatus({ binding }: { binding: GitStackBinding }) {
  const { t } = useTranslation()
  const status = binding.last_sync_status
  const failed = status === 'deploy_failed' || status === 'error'
  const pending = status === 'deploying'
  const label = status && statusLabels[status]
  return (
    <ToneBadge dot pulse={pending} tone={failed ? 'danger' : pending ? 'pending' : status ? 'success' : 'muted'}>
      {binding.branch} · {label ? t(label, { defaultValue: status }) : status || t('ui.stacks.gitSync')}
    </ToneBadge>
  )
}
