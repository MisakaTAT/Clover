import { DialogPresence } from '@/shared/components/dialog-presence'
import { LoadingState } from '@/shared/components/loading-state'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { GitBranch, RefreshCw, Settings2 } from 'lucide-react'
import { BindingDialog } from '@/features/stacks/ui/binding-dialog'
import { Button } from '@/shared/ui/button'
import { Badge } from '@/shared/ui/badge'
import { getErrorMessage } from '@/shared/lib/errors'
import { commands, type GitStackBinding } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useGitStackSync } from '@/features/gitops/api/use-git-stacks'
import { statusLabels } from '@/features/gitops/model/sync-status'

export function GitSyncBar({ envId, stackId, disabled }: { envId: string; stackId: string; disabled?: boolean }) {
  const { t, i18n } = useTranslation()
  const qc = useQueryClient()
  const [dialog, setDialog] = useState(false)
  const query = useQuery({
    queryKey: qk.gitBinding(envId, stackId),
    queryFn: () => commands.getGitStackBinding(envId, stackId),
    refetchInterval: 15000,
  })
  // Background polls can update the files while this page is open.
  const previous = useRef<GitStackBinding | undefined>(undefined)
  useEffect(() => {
    const next = query.data
    if (!next) return
    const last = previous.current
    previous.current = next
    if (
      last &&
      last.stack_id === stackId &&
      next.last_sync_at !== last.last_sync_at &&
      (next.last_commit_sha !== last.last_commit_sha ||
        next.last_sync_status === 'deployed' ||
        next.last_sync_status === 'deploy_failed')
    ) {
      void qc.invalidateQueries({ queryKey: qk.stackDetail(envId, stackId), exact: true })
      void qc.invalidateQueries({ queryKey: qk.stacks(envId), exact: true })
      void qc.invalidateQueries({ queryKey: qk.containers(envId) })
    }
  }, [query.data, envId, stackId, qc])
  const sync = useGitStackSync(envId)
  if (query.error)
    return (
      <p role="alert">
        {getErrorMessage(query.error)} <Button onClick={() => void query.refetch()}>{t('ui.common.retry')}</Button>
      </p>
    )
  const binding = query.data
  if (!binding) return <LoadingState />
  const { repository_name, repository_url, branch, last_commit_sha, last_sync_at, last_sync_status, last_sync_error } =
    binding
  const props = { envId, binding, onClose: () => setDialog(false) }
  return (
    <section className="space-y-2 rounded-lg border bg-muted/20 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <GitBranch className="size-4 text-primary" />
        <strong title={repository_url}>{repository_name}</strong>
        <code className="break-all">{branch}</code>
        <code className="text-xs text-muted-foreground select-all" title={last_commit_sha ?? ''}>
          {last_commit_sha?.slice(0, 8)}
        </code>
        {last_sync_status && (
          <Badge variant="outline">
            {t(statusLabels[last_sync_status] ?? last_sync_status, { defaultValue: last_sync_status })}
          </Badge>
        )}
        {last_sync_at && (
          <time dateTime={last_sync_at} className="text-xs text-muted-foreground">
            {t('ui.gitops.last', { date: new Date(last_sync_at).toLocaleString(i18n.language) })}
          </time>
        )}
      </div>
      {last_sync_error && (
        <p role="alert" className="text-xs text-destructive">
          {t(`backend.errors.${last_sync_error}.message`, { defaultValue: last_sync_error })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled || sync.busy} onClick={() => sync.run({ stackId })}>
          <RefreshCw className={sync.pendingId === stackId ? 'animate-spin' : ''} />
          {t('ui.gitops.sync')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || sync.busy}
          onClick={() => sync.run({ stackId, force: true })}
        >
          {t('ui.gitops.force')}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled || sync.busy} onClick={() => setDialog(true)}>
          <Settings2 />
          {t('ui.gitops.settings')}
        </Button>
      </div>
      <DialogPresence>{dialog && <BindingDialog {...props} />}</DialogPresence>
    </section>
  )
}
