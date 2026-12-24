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
    <span className="inline-flex min-w-0 items-center gap-1.5 align-middle">
      <code className="truncate text-xs text-muted-foreground" title={binding.branch}>
        {binding.branch}
      </code>
      <ToneBadge
        className="max-w-full"
        dot
        pulse={pending}
        tone={failed ? 'danger' : pending ? 'pending' : status ? 'success' : 'muted'}
      >
        {label ? t(label, { defaultValue: status }) : status || t('ui.stacks.gitSync')}
      </ToneBadge>
    </span>
  )
}
