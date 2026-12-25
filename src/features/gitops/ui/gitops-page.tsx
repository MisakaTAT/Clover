import { DialogPresence } from '@/shared/components/dialog-presence'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { useGitRepositories } from '@/features/gitops/api/use-git-repositories'
import { RepositoryDialog } from '@/features/gitops/ui/repository-dialog'
import { RepositoryOverview } from '@/features/gitops/ui/repository-overview'
import { RepositoryStacks } from '@/features/gitops/ui/repository-stacks'
import { LoadingState, ConfirmDialog, EmptyState, PageContent, PageShell } from '@/shared/components'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { commands, type GitRepositorySummary } from '@/types/app-bindings'

type Dialog = { kind: 'add' } | { kind: 'edit' | 'remove'; repo: GitRepositorySummary }

export function GitOPSPage() {
  const { t } = useTranslation()
  const list = useGitRepositories()
  const { active, environments } = useEnvironmentContext()
  const [targetId, setTargetId] = useState<string>()
  const target = environments.find((env) => env.id === (targetId ?? active?.id)) ?? environments[0]
  const [selectedId, setSelectedId] = useState<string>()
  const [dialog, setDialog] = useState<Dialog>()
  const remove = useInvalidatingMutation({
    mutationFn: (id: string) => commands.deleteGitRepository(id),
    invalidate: [qk.gitRepositories()],
  })
  const repositories = list.data ?? []
  const selected = repositories.find((repo) => repo.id === selectedId) ?? repositories[0]
  const close = () => setDialog(undefined)
  const add = () => setDialog({ kind: 'add' })
  useCreateIntent(add)

  return (
    <PageShell>
      {list.isPending ? (
        <LoadingState />
      ) : list.error ? (
        <div className="m-auto text-center" role="alert">
          <EmptyState
            compact
            title={getErrorMessage(list.error)}
            action={
              <Button variant="outline" onClick={() => void list.refetch()}>
                {t('ui.common.retry')}
              </Button>
            }
          />
        </div>
      ) : !selected ? (
        <PageContent padded={false}>
          <EmptyState
            illustration="gitops"
            title={t('ui.gitops.title')}
            description={t('ui.gitops.empty')}
            action={
              <Button onClick={add}>
                <Plus />
                {t('ui.gitops.add')}
              </Button>
            }
          />
        </PageContent>
      ) : (
        <PageContent innerClassName="space-y-4">
          <RepositoryOverview
            repo={selected}
            repositories={repositories}
            onSelect={setSelectedId}
            onAdd={add}
            removing={remove.isPending && remove.variables === selected.id}
            onEdit={() => setDialog({ kind: 'edit', repo: selected })}
            onRemove={() => setDialog({ kind: 'remove', repo: selected })}
          />
          <RepositoryStacks
            key={selected.id + ':' + target?.id}
            repository={selected}
            env={target}
            onSelect={setTargetId}
          />
        </PageContent>
      )}
      <DialogPresence>
        {dialog && dialog.kind !== 'remove' && (
          <RepositoryDialog
            row={dialog.kind === 'edit' ? dialog.repo : undefined}
            onClose={close}
            onSaved={(repo) => {
              setSelectedId(repo.id)
              close()
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {dialog?.kind === 'remove' && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) close()
            }}
            title={t('ui.gitops.remove', { name: dialog.repo.name })}
            destructive
            confirmText={t('ui.common.delete')}
            onConfirm={() => remove.mutate(dialog.repo.id)}
          />
        )}
      </DialogPresence>
    </PageShell>
  )
}
