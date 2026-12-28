import { MISSING_VALUE } from '@/shared/lib/format'
import { lazy, Suspense, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileDiff, History, RefreshCw } from 'lucide-react'
import { commands, type GitCommitSummary, type GitStackBinding, type GitSyncPreview } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { EmptyState } from '@/shared/components/empty-state'
import { LoadingState } from '@/shared/components/loading-state'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/shared/components/alert-dialog'

const StackDiff = lazy(() => import('@/features/stacks/ui/stack-diff'))

type Props = {
  mode: 'check' | 'history'
  envId: string
  binding: GitStackBinding
  disabled: boolean
  onClose: () => void
  onApply: (rollbackSha?: string, pauseAutoSync?: boolean) => void
}

export function GitReviewDialog({ mode, envId, binding, disabled, onClose, onApply }: Props) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<GitCommitSummary>()
  const [pauseAutoSync, setPauseAutoSync] = useState(true)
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
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t(preview ? 'ui.gitops.check' : 'ui.gitops.history')}
      icon={preview ? FileDiff : History}
      widthClassName={preview ? 'w-[min(1140px,94vw)]' : 'w-[min(720px,94vw)]'}
      heightClassName="h-[min(80vh,640px)]"
      footer={
        preview &&
        data &&
        !Array.isArray(data) &&
        data.has_changes && (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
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
        <LoadingState />
      ) : Array.isArray(data) ? (
        <>
          <div className="mb-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span className="break-all">
              {binding.repository_name} / <code className="text-foreground">{branch}</code>
            </span>
            <span>
              {t('ui.gitops.current')} {last_commit_sha ? <code>{last_commit_sha.slice(0, 8)}</code> : MISSING_VALUE}
            </span>
          </div>
          {data.length === 0 ? (
            <EmptyState compact title={t('ui.gitops.noCommits')} />
          ) : (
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
                    <p className="truncate text-xs text-muted-foreground tabular-nums">
                      {commit.author} · {formatDateTimeString(commit.committed_at)}
                    </p>
                  </div>
                  {last_commit_sha === commit.sha ? (
                    <span className="text-xs font-medium text-primary">{t('ui.gitops.current')}</span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setPauseAutoSync(true)
                        setSelected(commit)
                      }}
                    >
                      {t('ui.gitops.rollback')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {selected && (
            <AlertDialog
              open
              onOpenChange={(open) => {
                if (!open) setSelected(undefined)
              }}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('ui.gitops.rollback')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('ui.gitops.rollbackConfirm', { sha: selected.short_sha })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                {binding.auto_sync_interval_secs != null && (
                  <div className="grid gap-2 text-sm">
                    <label className="flex items-center gap-2">
                      <Checkbox checked={pauseAutoSync} onCheckedChange={setPauseAutoSync} />
                      {t('ui.gitops.pauseAutoSync')}
                    </label>
                    {!pauseAutoSync && <p className="text-muted-foreground">{t('ui.gitops.rollbackAutoSync')}</p>}
                  </div>
                )}
                <AlertDialogFooter>
                  <AlertDialogCancel variant="ghost">{t('ui.common.cancel')}</AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    disabled={busy}
                    onClick={() => {
                      onApply(selected.sha, pauseAutoSync)
                      setSelected(undefined)
                    }}
                  >
                    {t('ui.gitops.rollback')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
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
        <p className="text-xs break-words text-muted-foreground tabular-nums">
          {preview.commit_author} · {formatDateTimeString(preview.commit_time)}
        </p>
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {t('ui.gitops.current')}{' '}
          {preview.current_commit ? (
            <code title={preview.current_commit}>{preview.current_commit.slice(0, 8)}</code>
          ) : (
            MISSING_VALUE
          )}
        </span>
        {preview.env_changed && <span className="font-medium text-primary">{t('ui.gitops.envChanged')}</span>}
        <span>
          {t('ui.gitops.remote')} <code title={preview.remote_commit}>{preview.remote_commit.slice(0, 8)}</code>
        </span>
      </div>
      {preview.local_compose_yaml !== preview.remote_compose_yaml && (
        <div className="h-[48vh] min-w-0 overflow-hidden rounded-lg border">
          <Suspense fallback={<LoadingState />}>
            <StackDiff language="yaml" original={preview.local_compose_yaml} modified={preview.remote_compose_yaml} />
          </Suspense>
        </div>
      )}
      {!preview.has_changes && <p className="py-4 text-center text-muted-foreground">{t('ui.gitops.unchanged')}</p>}
    </div>
  )
}
