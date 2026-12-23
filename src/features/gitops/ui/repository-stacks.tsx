import { DialogPresence } from '@/shared/components/dialog-presence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Server } from 'lucide-react'
import { Link } from 'wouter'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useGitStacks, useGitStackSync } from '@/features/gitops/api/use-git-stacks'
import { RepositoryStackList } from '@/features/gitops/ui/repository-stack-list'
import { BindingDialog } from '@/features/stacks/ui/binding-dialog'
import { CreateGitStackDialog } from '@/features/stacks/ui/create-git-stack-dialog'
import { LoadingState, ConfirmDialog, EmptyState, FilterSelect, toast } from '@/shared/components'
import { APP_PATHS } from '@/shared/lib/app-router'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import type { GitRepositorySummary, GitStackEntry } from '@/types/app-bindings'

type Dialog = { kind: 'create' } | { kind: 'settings' | 'force'; entry: GitStackEntry }

export function RepositoryStacks({
  repository,
  env,
  onSelect,
}: {
  repository: GitRepositorySummary
  env?: Environment
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation()
  const { environments } = useEnvironmentContext()
  const envId = env?.id ?? ''
  const supported = env?.capabilities.host_shell
  const [dialog, setDialog] = useState<Dialog>()
  const stacks = useGitStacks(supported ? envId : '')
  const sync = useGitStackSync(envId)
  const linked = stacks.data?.filter(({ binding }) => binding.repository_id === repository.id)
  const close = () => setDialog(undefined)
  function run(entry: GitStackEntry, force = false) {
    if (!env || sync.busy || !supported) return
    sync.run({ stackId: entry.binding.stack_id, force, target: env.name + ' / ' + entry.stack_name })
  }

  return (
    <section className="@container overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <h2 className="text-[15px] font-semibold tracking-tight">{t('ui.gitops.linked')}</h2>
        {env && (
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <FilterSelect
              label={t('ui.nav.environments')}
              size="default"
              value={envId}
              onValueChange={onSelect}
              className="max-w-56 min-w-0 *:data-[slot=select-value]:min-w-0"
              options={environments.map((item) => ({
                value: item.id,
                label: (
                  <>
                    <Server className="size-3.5 text-muted-foreground" />
                    <span className="truncate" title={item.name}>
                      {item.name}
                    </span>
                  </>
                ),
              }))}
            />
            {supported && (
              <Button onClick={() => setDialog({ kind: 'create' })} disabled={sync.busy || !linked || !!stacks.error}>
                <Plus />
                {t('ui.gitops.createStack')}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className={linked ? 'motion-enter border-t' : 'border-t'}>
        {!supported ? (
          <EmptyState
            compact
            illustration="environments"
            title={t(env ? 'ui.stacks.unsupported' : 'ui.env.empty')}
            description={env ? undefined : t('ui.env.emptyBody')}
            action={
              <Link href={APP_PATHS.environments} className="text-sm font-medium text-primary hover:underline">
                {t('ui.env.manage')}
              </Link>
            }
          />
        ) : stacks.error ? (
          <div role="alert" className="flex items-center justify-between gap-3 p-4 text-sm text-destructive">
            {getErrorMessage(stacks.error)}
            <Button variant="outline" disabled={stacks.isFetching} onClick={() => void stacks.refetch()}>
              {t('ui.common.retry')}
            </Button>
          </div>
        ) : !linked ? (
          <LoadingState className="min-h-32" />
        ) : !linked.length ? (
          <EmptyState
            compact
            illustration="stacks"
            title={t('ui.gitops.noLinkedStacks')}
            description={t('ui.gitops.startStack')}
          />
        ) : (
          <RepositoryStackList
            entries={linked}
            envId={envId}
            busy={sync.busy}
            pendingId={sync.pendingId}
            onSync={run}
            onSettings={(entry) => setDialog({ kind: 'settings', entry })}
            onForce={(entry) => setDialog({ kind: 'force', entry })}
          />
        )}
      </div>
      <DialogPresence>
        {env && supported && dialog?.kind === 'create' && (
          <CreateGitStackDialog
            envId={envId}
            environmentName={env.name}
            initialRepository={repository}
            onCreated={(stack) => toast.success(t('ui.common.created') + ' · ' + env.name + ' / ' + stack.name)}
            onClose={close}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {env && supported && dialog?.kind === 'settings' && (
          <BindingDialog
            envId={envId}
            binding={dialog.entry.binding}
            target={env.name + ' / ' + dialog.entry.stack_name}
            onClose={close}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {env && supported && dialog?.kind === 'force' && (
          <ConfirmDialog
            open
            onOpenChange={close}
            destructive
            title={t('ui.gitops.force')}
            description={t('ui.gitops.confirmForce', {
              env: env.name,
              stack: dialog.entry.stack_name,
              branch: dialog.entry.binding.branch,
            })}
            confirmText={t('ui.gitops.force')}
            onConfirm={() => run(dialog.entry, true)}
          />
        )}
      </DialogPresence>
    </section>
  )
}
