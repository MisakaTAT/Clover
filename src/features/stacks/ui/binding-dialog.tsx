import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Settings2 } from 'lucide-react'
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
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      disableClose={update.isPending}
      icon={Settings2}
      title={t('ui.gitops.settings')}
      widthClassName="w-[min(540px,95vw)]"
      footer={
        <div className="flex justify-end">
          <Button disabled={update.isPending || !validBinding(source)} onClick={() => update.mutate()}>
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <fieldset className="grid gap-3 text-sm" disabled={update.isPending}>
        {target && <p className="rounded-lg bg-muted px-3 py-2 font-medium break-all">{target}</p>}
        <GitSourceFields source={source} onChange={setSource} />
      </fieldset>
    </StandardDialog>
  )
}
