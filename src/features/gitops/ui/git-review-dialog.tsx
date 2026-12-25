import { lazy, Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileDiff, History, RefreshCw } from 'lucide-react'
import { commands, type GitCommitSummary, type GitStackBinding, type GitSyncPreview } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { LoadingState } from '@/shared/components/loading-state'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { Button } from '@/shared/ui/button'

const StackDiff = lazy(() => import('@/features/stacks/ui/stack-diff'))

type Props = {
  mode: 'check' | 'history'
  envId: string
  binding: GitStackBinding
  disabled: boolean
  onClose: () => void
  onApply: (rollbackSha?: string) => void
}

export function GitReviewDialog({ mode, envId, binding, disabled, onClose, onApply }: Props) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<GitCommitSummary>()
  const { stack_id, branch, compose_path, env_path, last_commit_sha } = binding
  const preview = mode === 'check'
  const query = useQuery<GitSyncPreview | GitCommitSummary[]>({
    queryKey: [...qk.gitBinding(envId, stack_id), mode, branch, compose_path, env_path, last_commit_sha],
    queryFn: () =>
      preview ? commands.previewGitStackSync(envId, stack_id) : commands.listGitStackCommits(envId, stack_id, 30),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  })
  const data = query.data
  const busy = disabled || query.isFetching || query.isError
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      title={t(preview ? 'ui.gitops.check' : 'ui.gitops.history')}
      icon={preview ? FileDiff : History}
      widthClassName={preview ? 'w-[min(1140px,94vw)]' : 'w-[min(720px,94vw)]'}
      animateHeight={false}
      footer={
        preview &&
        data &&
        !Array.isArray(data) &&
        data.has_changes && (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('ui.common.cancel')}
            </Button>
            <Button disabled={busy} onClick={() => onApply()}>
              <RefreshCw />
              {t('ui.gitops.sync')}
            </Button>
          </div>
        )
      }
    >
      {query.error ? (
        <QueryErrorAlert error={query.error} busy={query.isFetching} onRetry={query.refetch} />
      ) : !data ? (
        <LoadingState className="min-h-32" />
      ) : Array.isArray(data) ? (
        <>
          <div className="mb-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span className="break-all">
              {binding.repository_name} / {branch}
            </span>
            <span>
              {t('ui.gitops.current')} <code>{last_commit_sha?.slice(0, 8) ?? '—'}</code>
            </span>
          </div>
          <ul className="divide-y rounded-lg border px-3 text-sm">
            {data.map((commit) => (
              <li key={commit.sha} className="flex items-center gap-3 py-3">
                <code className="text-xs select-all" title={commit.sha}>
                  {commit.short_sha}
                </code>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={commit.message}>
                    {commit.message}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {commit.author} · {formatDateTimeString(commit.committed_at)}
                  </p>
                </div>
                {last_commit_sha === commit.sha ? (
                  <span className="text-xs font-medium text-primary">{t('ui.gitops.current')}</span>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setSelected(commit)}>
                    {t('ui.gitops.rollback')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {selected && (
            <ConfirmDialog
              open
              destructive
              onOpenChange={() => setSelected(undefined)}
              title={t('ui.gitops.rollback')}
              description={t('ui.gitops.rollbackConfirm', { sha: selected.short_sha })}
              extra={
                binding.auto_sync_interval_secs && (
                  <p className="text-sm text-muted-foreground">{t('ui.gitops.rollbackAutoSync')}</p>
                )
              }
              confirmText={t('ui.gitops.rollback')}
              onConfirm={() => {
                if (!busy) onApply(selected.sha)
              }}
            />
          )}
        </>
      ) : (
        <SyncPreview preview={data} />
      )}
    </StandardDialog>
  )
}

function SyncPreview({ preview }: { preview: GitSyncPreview }) {
  const { t } = useTranslation()
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <div className="min-w-0">
        <p className="font-medium break-words">{preview.commit_message}</p>
        <p className="text-xs break-words text-muted-foreground">
          {preview.commit_author} · {formatDateTimeString(preview.commit_time)}
        </p>
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {t('ui.gitops.current')}{' '}
          <code title={preview.current_commit ?? ''}>{preview.current_commit?.slice(0, 8) ?? '—'}</code>
        </span>
        {preview.env_changed && <span className="font-medium text-primary">{t('ui.gitops.envChanged')}</span>}
        <span>
          {t('ui.gitops.remote')} <code title={preview.remote_commit}>{preview.remote_commit.slice(0, 8)}</code>
        </span>
      </div>
      {preview.has_changes ? (
        <div className="h-[48vh] min-w-0 overflow-hidden rounded-lg border">
          <Suspense fallback={<LoadingState />}>
            <StackDiff language="yaml" original={preview.local_compose_yaml} modified={preview.remote_compose_yaml} />
          </Suspense>
        </div>
      ) : (
        <p className="py-4 text-center text-muted-foreground">{t('ui.gitops.unchanged')}</p>
      )}
    </div>
  )
}
