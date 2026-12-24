import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { StackIcon } from '@/shared/lib/resource-icons'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { environmentPath } from '@/shared/lib/app-router'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { useCreateStack } from '@/features/stacks/api/use-stacks'
import { DEFAULT_COMPOSE, resolveEnv, validStackName, type EnvDraft } from '@/features/stacks/model/env-vars'
import { StackNameField, StackPaths, ComposeEditor, EnvEditor } from '@/features/stacks/ui/stack-editors'

export function CreateStackDialog({
  envId,
  onClose,
  operation,
}: {
  envId: string
  onClose: () => void
  operation: ReturnType<typeof useStackOperation>
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const [name, setName] = useState('')
  const [directory, setDirectory] = useState('')
  const [file, setFile] = useState('')
  const [yaml, setYaml] = useState(DEFAULT_COMPOSE)
  const [draft, setDraft] = useState<EnvDraft>({ vars: [] })
  const [deploy, setDeploy] = useState(false)
  const create = useCreateStack(envId, (stack) => {
    if (deploy) {
      onClose()
      void operation.run(stack, 'up')
    }
  })
  const deploying = operation.log?.status === 'inProgress'
  const { vars } = resolveEnv(draft)
  function submit() {
    if (!vars) return
    create.mutate(
      {
        name,
        working_dir: directory.trim() || null,
        compose_file: file.trim() || null,
        compose_yaml: yaml,
        env_vars: vars,
      },
      {
        onSuccess: (stack) => !deploy && navigate(environmentPath(envId, 'stacks', stack.id)),
      }
    )
  }
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      title={t('ui.stacks.create')}
      icon={StackIcon}
      widthClassName="w-[min(780px,95vw)] min-w-0"
      disableClose={create.isPending}
      footer={
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={deploy}
              disabled={create.isPending || (deploying && !deploy)}
              onCheckedChange={setDeploy}
            />
            {t('ui.stacks.deploy')}
          </label>
          <Button
            disabled={create.isPending || (deploy && deploying) || !validStackName(name) || !vars || !yaml.trim()}
            onClick={submit}
          >
            {t(create.isPending ? 'ui.common.creating' : 'ui.common.create')}
          </Button>
        </div>
      }
    >
      <fieldset disabled={create.isPending} className="space-y-4">
        <StackNameField value={name} onChange={setName} />
        <StackPaths {...{ directory, file, setDirectory, setFile }} />
        <h3 className="mb-2 text-sm font-medium">{t('ui.stacks.compose')}</h3>
        <ComposeEditor
          compact
          value={yaml}
          error={create.variables?.compose_yaml === yaml ? create.error : null}
          onChange={setYaml}
          readOnly={create.isPending}
        />
        <h3 className="mb-2 text-sm font-medium">{t('ui.stacks.env')}</h3>
        <EnvEditor draft={draft} onChange={setDraft} />
      </fieldset>
    </StandardDialog>
  )
}
