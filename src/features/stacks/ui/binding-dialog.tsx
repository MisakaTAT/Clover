import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Settings2, Unlink } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { commands, type GitStackBinding, type UpdateGitStackBindingInput } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { validBinding } from '@/features/gitops/model/repository-form'
import { GitSourceFields } from '@/features/stacks/ui/create-git-stack-dialog'

type DialogProps = { envId: string; target?: string; binding: GitStackBinding; onClose: () => void }

export function BindingDialog({ envId, binding, target, onClose }: DialogProps) {
  const { t } = useTranslation()
  const { branch, compose_path, env_path, auto_sync_interval_secs, stack_id } = binding
  const [confirmDetach, setConfirmDetach] = useState(false)
  const qc = useQueryClient()
  const [source, setSource] = useState<UpdateGitStackBindingInput>({
    branch,
    compose_path,
    env_path,
    auto_sync_interval_secs,
  })
  const update = useInvalidatingMutation({
    mutationFn: () => commands.updateGitStackBinding(envId, stack_id, source),
    invalidate: [qk.gitBinding(envId, stack_id), qk.gitBindings(envId)],
    onSuccess: onClose,
  })
  const detach = useInvalidatingMutation({
    mutationFn: () => commands.detachGitStackBinding(envId, stack_id),
    onSuccess: async () => {
      onClose()
      await qc.invalidateQueries({ queryKey: qk.stackDetail(envId, stack_id), exact: true })
      qc.removeQueries({ queryKey: qk.gitBinding(envId, stack_id) })
      await Promise.all(
        [qk.stacks(envId), qk.gitBindings(envId)].map((queryKey) => qc.invalidateQueries({ queryKey, exact: true }))
      )
    },
  })
  const busy = update.isPending || detach.isPending
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      disableClose={busy}
      icon={Settings2}
      title={t('ui.gitops.settings')}
      widthClassName="w-[min(540px,95vw)]"
      footer={
        <div className="flex justify-between gap-2">
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => setConfirmDetach(true)}
          >
            <Unlink />
            {t('ui.gitops.detach')}
          </Button>
          <Button disabled={busy || !validBinding(source)} onClick={() => update.mutate()}>
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <fieldset className="grid gap-3 text-sm" disabled={busy}>
        {target && <p className="rounded-lg bg-muted px-3 py-2 font-medium break-all">{target}</p>}
        <GitSourceFields source={source} onChange={setSource} />
      </fieldset>
      <ConfirmDialog
        open={confirmDetach}
        onOpenChange={setConfirmDetach}
        destructive
        title={t('ui.gitops.detach')}
        description={t('ui.gitops.detachConfirm', { repo: binding.repository_name })}
        confirmText={t('ui.gitops.detach')}
        onConfirm={() => detach.mutate()}
      />
    </StandardDialog>
  )
}
