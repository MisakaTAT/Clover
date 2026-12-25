import { formatDateTimeString } from '@/shared/lib/datetime'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { translateErrorCode } from '@/shared/lib/errors'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { LoadingState } from '@/shared/components/loading-state'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileDiff, GitBranch, History, RefreshCw, Settings2 } from 'lucide-react'
import { GitReviewDialog } from '@/features/gitops/ui/git-review-dialog'
import { BindingDialog } from '@/features/stacks/ui/binding-dialog'
import { Button } from '@/shared/ui/button'
import { GitStackStatus } from '@/features/stacks/ui/git-stack-status'
import { commands, type GitStackBinding } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useGitStackSync } from '@/features/gitops/api/use-git-stacks'

export function GitSyncBar({ envId, stackId, disabled }: { envId: string; stackId: string; disabled?: boolean }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [dialog, setDialog] = useState<'settings' | 'check' | 'history'>()
  const close = () => setDialog(undefined)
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
  if (query.error) return <QueryErrorAlert compact error={query.error} onRetry={query.refetch} />
  const binding = query.data
  if (!binding) return <LoadingState />
  const { repository_name, repository_url, last_commit_sha, last_sync_at, last_sync_error } = binding
  return (
    <section className="space-y-2 rounded-lg border bg-muted/20 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <GitBranch className="size-4 text-primary" />
        <strong title={repository_url}>{repository_name}</strong>
        <GitStackStatus binding={binding} />
        <code className="text-xs text-muted-foreground select-all" title={last_commit_sha ?? ''}>
          {last_commit_sha?.slice(0, 8)}
        </code>
        {last_sync_at && (
          <time dateTime={last_sync_at} className="text-xs text-muted-foreground tabular-nums">
            {t('ui.gitops.last', { date: formatDateTimeString(last_sync_at) })}
          </time>
        )}
      </div>
      {last_sync_error && (
        <p role="alert" className="text-xs text-destructive">
          {translateErrorCode(last_sync_error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={disabled || sync.busy}
          onClick={() => sync.run({ stackId, target: repository_name })}
        >
          <RefreshCw className={sync.pendingId === stackId ? 'animate-spin' : ''} />
          {t('ui.gitops.sync')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || sync.busy}
          onClick={() => sync.run({ stackId, target: repository_name, force: true })}
        >
          {t('ui.gitops.force')}
        </Button>
        <Button size="sm" variant="outline" disabled={disabled || sync.busy} onClick={() => setDialog('check')}>
          <FileDiff />
          {t('ui.gitops.check')}
        </Button>
        <Button size="sm" variant="outline" disabled={disabled || sync.busy} onClick={() => setDialog('history')}>
          <History />
          {t('ui.gitops.history')}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled || sync.busy} onClick={() => setDialog('settings')}>
          <Settings2 />
          {t('ui.gitops.settings')}
        </Button>
      </div>
      <DialogPresence>
        {dialog === 'settings' && <BindingDialog envId={envId} binding={binding} onClose={close} />}
      </DialogPresence>
      <DialogPresence>
        {(dialog === 'check' || dialog === 'history') && (
          <GitReviewDialog
            mode={dialog}
            envId={envId}
            binding={binding}
            disabled={disabled || sync.busy}
            onClose={close}
            onApply={(rollbackSha, pauseAutoSync) => {
              sync.run({ stackId, target: repository_name, rollbackSha, pauseAutoSync })
              close()
            }}
          />
        )}
      </DialogPresence>
    </section>
  )
}
