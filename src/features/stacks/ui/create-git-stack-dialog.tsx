import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { Details } from '@/shared/components/expandable'
import { LoadingState, FilterSelect, MonoInput } from '@/shared/components'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQueryClient } from '@tanstack/react-query'
import { GitBranch } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Switch } from '@/shared/ui/switch'
import { APP_PATHS, environmentPath } from '@/shared/lib/app-router'
import {
  commands,
  type GitRepositorySummary,
  type StackSummary,
  type CreateGitStackInput,
  type UpdateGitStackBindingInput,
} from '@/types/app-bindings'
import { invalidateCreatedStack } from '@/features/stacks/api/use-stacks'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { useGitRepositories } from '@/features/gitops/api/use-git-repositories'
import { validBinding, validBranch, validGitPath } from '@/features/gitops/model/repository-form'
import { resolveEnv, validStackName, type EnvDraft } from '@/features/stacks/model/env-vars'
import { StackNameField, EnvEditor } from '@/features/stacks/ui/stack-editors'

const intervals = [60, 300, 900, 1800, 3600]
export function GitSourceFields({
  source,
  onChange,
}: {
  source: UpdateGitStackBindingInput
  onChange: (v: UpdateGitStackBindingInput) => void
}) {
  const { t } = useTranslation()
  const seconds = source.auto_sync_interval_secs
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1.5">
          {t('ui.gitops.branch')}
          <MonoInput
            name="branch"
            placeholder="main"
            required
            value={source.branch}
            aria-invalid={!validBranch(source.branch)}
            onChange={(e) => onChange({ ...source, branch: e.target.value })}
          />
        </label>
        <label className="grid gap-1.5">
          {t('ui.gitops.interval')}
          <FilterSelect
            size="default"
            className="w-full"
            label={t('ui.gitops.interval')}
            value={String(seconds ?? 0)}
            onValueChange={(v) => onChange({ ...source, auto_sync_interval_secs: Number(v) || null })}
            options={[
              { value: '0', label: t('ui.gitops.manual') },
              ...(seconds && !intervals.includes(seconds) ? [{ value: String(seconds), label: seconds + 's' }] : []),
              ...intervals.map((n) => ({ value: String(n), label: t('ui.gitops.minutes', { minutes: n / 60 }) })),
            ]}
          />
        </label>
        <label className="grid gap-1.5">
          {t('ui.gitops.composePath')}
          <MonoInput
            name="compose_path"
            placeholder="docker-compose.yml"
            value={source.compose_path}
            required
            aria-invalid={!validGitPath(source.compose_path)}
            onChange={(e) => onChange({ ...source, compose_path: e.target.value })}
          />
        </label>
        <label className="grid gap-1.5">
          {t('ui.gitops.envPath')}
          <MonoInput
            name="env_path"
            value={source.env_path ?? ''}
            placeholder=".env"
            aria-invalid={!!source.env_path && !validGitPath(source.env_path)}
            onChange={(e) => onChange({ ...source, env_path: e.target.value || null })}
          />
        </label>
      </div>
      {!validBinding(source) && (
        <p role="alert" className="text-xs text-destructive">
          {t(
            !validBranch(source.branch)
              ? 'backend.errors.gitops.invalid.message'
              : 'backend.errors.gitops.path_invalid.message'
          )}
        </p>
      )}
    </>
  )
}

export function CreateGitStackDialog({
  envId,
  onClose,
  initialRepository,
  environmentName,
  onCreated,
}: {
  envId: string
  onClose: () => void
  initialRepository?: GitRepositorySummary
  environmentName?: string
  onCreated?: (stack: StackSummary) => void
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const qc = useQueryClient()
  const repos = useGitRepositories()
  const [name, setName] = useState('')
  const [repoId, setRepoId] = useState(initialRepository?.id ?? '')
  const [source, setSource] = useState<UpdateGitStackBindingInput>({
    branch: initialRepository?.default_branch ?? 'main',
    compose_path: 'docker-compose.yml',
    env_path: null,
    auto_sync_interval_secs: null,
  })
  const [directory, setDirectory] = useState('')
  const [draft, setDraft] = useState<EnvDraft>({ vars: [] })
  const [deploy, setDeploy] = useState(false)
  const { vars } = resolveEnv(draft)
  const create = useInvalidatingMutation({
    mutationFn: (input: CreateGitStackInput) => commands.createGitStack(envId, input),
    gcTime: 0,
    onSettled: () => invalidateCreatedStack(qc, envId),
    onSuccess: (stack) => {
      onClose()
      if (onCreated) onCreated(stack)
      else navigate(environmentPath(envId, 'stacks', stack.id))
    },
  })
  function submit() {
    if (!vars) return
    create.mutate({
      ...source,
      name,
      repository_id: repoId,
      working_dir: directory.trim() || null,
      env_vars: vars,
      deploy_now: deploy,
    })
  }
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      title={t(initialRepository ? 'ui.gitops.createStack' : 'ui.gitops.fromGit')}
      icon={GitBranch}
      widthClassName="w-[min(660px,95vw)]"
      heightClassName="h-[min(80vh,620px)]"
      disableClose={create.isPending}
      footer={
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={deploy} disabled={create.isPending} onCheckedChange={setDeploy} />
            {t('ui.stacks.deploy')}
          </label>
          <Button
            disabled={
              !repos.data?.some((repo) => repo.id === repoId) ||
              !validStackName(name) ||
              !validBinding(source) ||
              !vars ||
              create.isPending
            }
            onClick={submit}
          >
            {t(create.isPending ? 'ui.common.creating' : deploy ? 'ui.gitops.createDeploy' : 'ui.common.create')}
          </Button>
        </div>
      }
    >
      {repos.error ? (
        <QueryErrorAlert compact error={repos.error} onRetry={repos.refetch} />
      ) : repos.isPending ? (
        <LoadingState />
      ) : !repos.data.length ? (
        <div className="grid justify-items-start gap-3 text-sm">
          {t('ui.gitops.empty')}
          <Button
            onClick={() => {
              onClose()
              navigate(APP_PATHS.gitops)
            }}
          >
            {t('ui.gitops.title')}
          </Button>
        </div>
      ) : (
        <fieldset disabled={create.isPending} className="grid gap-4 text-sm">
          {initialRepository ? (
            <dl className="grid grid-cols-2 gap-4 rounded-lg border bg-surface-subtle/50 p-3">
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{t('ui.gitops.repository')}</dt>
                <dd className="mt-1 truncate font-medium" title={initialRepository.url}>
                  {initialRepository.name}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{t('ui.gitops.target')}</dt>
                <dd className="mt-1 font-medium break-all">{environmentName}</dd>
              </div>
            </dl>
          ) : (
            <label className="grid gap-1.5">
              {t('ui.gitops.repository')}
              <FilterSelect
                size="default"
                className="w-full"
                label={t('ui.gitops.repository')}
                value={repoId}
                placeholder={t('ui.gitops.choose')}
                onValueChange={(id) => {
                  const repo = repos.data.find((row) => row.id === id)
                  setRepoId(id)
                  if (repo) setSource({ ...source, branch: repo.default_branch })
                }}
                options={repos.data.map((repo) => ({ value: repo.id, label: repo.name }))}
              />
            </label>
          )}
          <StackNameField value={name} onChange={setName} />
          <GitSourceFields source={source} onChange={setSource} />
          <label className="grid gap-1.5">
            {t('ui.stacks.directory')}
            <MonoInput
              placeholder={t('ui.common.default')}
              value={directory}
              onChange={(e) => setDirectory(e.target.value)}
            />
          </label>
          <Details>
            <summary className="mb-2 cursor-pointer">{t('ui.gitops.overrides')}</summary>
            <EnvEditor draft={draft} onChange={setDraft} />
          </Details>
        </fieldset>
      )}
    </StandardDialog>
  )
}
