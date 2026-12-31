import { MISSING_VALUE } from '@/shared/lib/format'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { copyText } from '@/shared/lib/clipboard'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { translateErrorCode } from '@/shared/lib/errors'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { LoadingState } from '@/shared/components'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, FileDiff, GitBranch, History, RefreshCw, Settings2 } from 'lucide-react'
import { GitReviewDialog } from '@/features/gitops/ui/git-review-dialog'
import { BindingDialog } from '@/features/stacks/ui/binding-dialog'
import { ForceRecreateDialog } from '@/features/stacks/ui/force-recreate-dialog'
import { Button } from '@/shared/ui/button'
import { surfaceCard } from '@/shared/styles/variants'
import { GitStackStatus } from '@/features/stacks/ui/git-stack-status'
import { commands, type GitStackBinding } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useGitStackSync } from '@/features/gitops/api/use-git-stacks'

export function GitSyncBar({
  envId,
  stackId,
  stackName,
  disabled,
}: {
  envId: string
  stackId: string
  stackName: string
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [dialog, setDialog] = useState<'settings' | 'check' | 'history' | 'force'>()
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
  const {
    repository_name,
    repository_url,
    branch,
    compose_path,
    env_path,
    auto_sync_interval_secs,
    last_commit_sha,
    last_sync_at,
    last_sync_error,
  } = binding
  const schedule = !auto_sync_interval_secs
    ? t('ui.gitops.manual')
    : auto_sync_interval_secs % 60 === 0
      ? t('ui.gitops.minutes', { minutes: auto_sync_interval_secs / 60 })
      : `${auto_sync_interval_secs}s`
  const fields = [
    { label: t('ui.gitops.branch'), value: <code className="truncate select-all">{branch}</code>, title: branch },
    {
      label: t('ui.gitops.composePath'),
      value: <code className="truncate select-all">{compose_path}</code>,
      title: compose_path,
    },
    {
      label: t('ui.gitops.envPath'),
      value: env_path ? <code className="truncate select-all">{env_path}</code> : MISSING_VALUE,
      title: env_path ?? undefined,
    },
    { label: t('ui.gitops.schedule'), value: <span className="tabular-nums">{schedule}</span> },
    {
      label: t('ui.gitops.commit'),
      value: last_commit_sha ? (
        <code className="select-all" title={last_commit_sha}>
          {last_commit_sha.slice(0, 8)}
        </code>
      ) : (
        MISSING_VALUE
      ),
    },
    {
      label: t('ui.gitops.lastSync'),
      value: last_sync_at ? (
        <time dateTime={last_sync_at} className="tabular-nums">
          {formatDateTimeString(last_sync_at)}
        </time>
      ) : (
        MISSING_VALUE
      ),
    },
  ]

  return (
    <section className={`overflow-hidden text-sm ${surfaceCard}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <GitBranch className="size-4 shrink-0 text-primary" />
            <strong className="truncate">{repository_name}</strong>
            <GitStackStatus binding={binding} />
          </div>
          {repository_url && (
            <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <code className="truncate select-text" title={repository_url}>
                {repository_url}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t('ui.common.copy')}
                title={t('ui.common.copy')}
                onClick={() => void copyText(repository_url, t('ui.gitops.copied'))}
              >
                <Copy className="size-3.5" />
              </Button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            disabled={disabled || sync.busy}
            onClick={() => sync.run({ stackId, target: repository_name })}
          >
            <RefreshCw className={sync.pendingId === stackId ? 'animate-spin' : ''} />
            {t('ui.gitops.sync')}
          </Button>
          <Button size="sm" variant="outline" disabled={disabled || sync.busy} onClick={() => setDialog('force')}>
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
          <Button size="sm" variant="outline" disabled={disabled || sync.busy} onClick={() => setDialog('settings')}>
            <Settings2 />
            {t('ui.gitops.settings')}
          </Button>
        </div>
      </div>
      {last_sync_error && (
        <p
          role="alert"
          className="border-b border-destructive/20 bg-destructive/[0.05] px-4 py-2 text-xs text-destructive"
        >
          {translateErrorCode(last_sync_error)}
        </p>
      )}
      <dl className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(({ label, value, title }) => (
          <div key={label} className="min-w-0 space-y-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="flex min-w-0 items-center text-compact font-medium text-foreground" title={title}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <DialogPresence>
        {dialog === 'force' && (
          <ForceRecreateDialog
            envId={envId}
            stack={stackName}
            branch={branch}
            onClose={close}
            onConfirm={() => {
              if (!disabled && !sync.busy) sync.run({ stackId, target: stackName, force: true })
            }}
          />
        )}
      </DialogPresence>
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
