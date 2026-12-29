import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQueryClient } from '@tanstack/react-query'
import { FolderSearch, GitBranch, Layers, Rocket, Save, Sparkles } from 'lucide-react'
import { useGitRepositories } from '@/features/gitops/api/use-git-repositories'
import { validBinding } from '@/features/gitops/model/repository-form'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import {
  invalidateCreatedStack,
  useCreateStack,
  usePreviewHostDir,
  useRegisterStackDir,
} from '@/features/stacks/api/use-stacks'
import { STACK_TEMPLATES } from '@/features/stacks/model/compose-yaml'
import { DEFAULT_COMPOSE, resolveEnv, validStackName, type EnvDraft } from '@/features/stacks/model/env-vars'
import { ComposeWorkbench } from '@/features/stacks/ui/compose-workbench'
import { GitSourceFields } from '@/features/stacks/ui/create-git-stack-dialog'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import { ComposeEditor, EnvEditor, StackNameField, StackPaths } from '@/features/stacks/ui/stack-editors'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { qk } from '@/shared/api/query-keys'
import { EntityHero, FilterSelect, MonoInput, PageContent, PageShell } from '@/shared/components'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { APP_PATHS, environmentPath } from '@/shared/lib/app-router'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Switch } from '@/shared/ui/switch'
import {
  commands,
  type CreateGitStackInput,
  type HostDirPreview,
  type UpdateGitStackBindingInput,
} from '@/types/app-bindings'

type CreateMode = 'manual' | 'git' | 'existing'

function parseMode(raw: string | null): CreateMode {
  if (raw === 'git' || raw === 'existing') return raw
  return 'manual'
}

export default function CreateStackPage({ envId, isLocal = false }: { envId: string; isLocal?: boolean }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const params = usePageParams()
  const qc = useQueryClient()
  const [mode, setMode] = useState<CreateMode>(() => parseMode(params.get('mode')))

  // Manual compose state
  const [name, setName] = useState('')
  const [directory, setDirectory] = useState('')
  const [file, setFile] = useState('')
  const [yaml, setYaml] = useState(DEFAULT_COMPOSE)
  const [envDraft, setEnvDraft] = useState<EnvDraft>({ vars: [] })
  const operation = useStackOperation(envId)
  const create = useCreateStack(envId, (stack) => navigate(environmentPath(envId, 'stacks', stack.id)))
  const { vars: manualVars } = resolveEnv(envDraft)

  // GitOps state
  const repos = useGitRepositories()
  const [gitName, setGitName] = useState('')
  const [repoId, setRepoId] = useState(params.get('repo') ?? '')
  const [gitDir, setGitDir] = useState('')
  const [gitDeployNow, setGitDeployNow] = useState(true)
  const [gitEnvDraft, setGitEnvDraft] = useState<EnvDraft>({ vars: [] })
  const [gitSource, setGitSource] = useState<UpdateGitStackBindingInput>({
    branch: 'main',
    compose_path: 'docker-compose.yml',
    env_path: null,
    auto_sync_interval_secs: null,
  })
  const { vars: gitVars } = resolveEnv(gitEnvDraft)
  const selectedRepoId = repoId || repos.data?.[0]?.id || ''
  const createGit = useInvalidatingMutation({
    mutationFn: (input: CreateGitStackInput) => commands.createGitStack(envId, input),
    gcTime: 0,
    onSuccess: (stack) => navigate(environmentPath(envId, 'stacks', stack.id)),
    onSettled: () =>
      Promise.all([invalidateCreatedStack(qc, envId), qc.invalidateQueries({ queryKey: qk.gitBindings(envId) })]),
  })

  // Existing host directory state
  const [existingDir, setExistingDir] = useState('')
  const [existingFile, setExistingFile] = useState('')
  const [existingName, setExistingName] = useState('')
  const [preview, setPreview] = useState<HostDirPreview | null>(null)
  const previewDir = usePreviewHostDir(envId)
  const registerDir = useRegisterStackDir(envId)

  const busy = create.isPending || operation.busy || createGit.isPending || registerDir.isPending

  function submitManual(deploy: boolean) {
    if (!manualVars || !validStackName(name) || !yaml.trim() || busy) return
    const input = {
      name,
      working_dir: directory.trim() || null,
      compose_file: file.trim() || null,
      compose_yaml: yaml,
      env_vars: manualVars,
    }
    if (deploy) {
      operation.start(name, { kind: 'create', input })
    } else {
      create.mutate(input)
    }
  }

  function submitGit() {
    if (!gitVars || !validStackName(gitName) || !selectedRepoId || !validBinding(gitSource) || busy) return
    createGit.mutate({
      name: gitName,
      repository_id: selectedRepoId,
      branch: gitSource.branch,
      compose_path: gitSource.compose_path,
      env_path: gitSource.env_path,
      auto_sync_interval_secs: gitSource.auto_sync_interval_secs,
      working_dir: gitDir.trim() || null,
      env_vars: gitVars,
      deploy_now: gitDeployNow,
    })
  }

  function runPreview() {
    if (!existingDir.trim()) return
    previewDir.mutate(
      { workingDir: existingDir.trim(), composeFile: existingFile.trim() || undefined },
      {
        onSuccess: (result) => {
          setPreview(result)
          setExistingDir(result.working_dir)
          setExistingFile(result.compose_file)
          if (!existingName.trim() && result.project_name) setExistingName(result.project_name)
        },
      }
    )
  }

  function submitExisting() {
    if (!validStackName(existingName) || !existingDir.trim() || busy) return
    registerDir.mutate(
      {
        project_name: existingName.trim(),
        working_dir: existingDir.trim(),
        compose_file: existingFile.trim() || null,
      },
      { onSuccess: ({ summary }) => navigate(environmentPath(envId, 'stacks', summary.id)) }
    )
  }

  function applyTemplate(templateId: string) {
    const found = STACK_TEMPLATES.find((item) => item.id === templateId)
    if (!found) return
    setYaml(found.yaml)
    setEnvDraft({ vars: found.env })
  }

  return (
    <PageShell>
      <EntityHero
        title={t('ui.stacks.create')}
        meta={
          <SegmentedControl
            aria-label={t('ui.stacks.create')}
            value={mode}
            onValueChange={setMode}
            options={[
              {
                value: 'manual',
                label: (
                  <>
                    <Layers className="size-3.5" />
                    {t('ui.stacks.createMode.manual')}
                  </>
                ),
              },
              {
                value: 'git',
                label: (
                  <>
                    <GitBranch className="size-3.5" />
                    {t('ui.stacks.createMode.git')}
                  </>
                ),
              },
              {
                value: 'existing',
                label: (
                  <>
                    <FolderSearch className="size-3.5" />
                    {t('ui.stacks.createMode.existing')}
                  </>
                ),
              },
            ]}
          />
        }
        actions={
          mode === 'manual' ? (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                disabled={busy || !validStackName(name) || !manualVars || !yaml.trim()}
                onClick={() => submitManual(false)}
              >
                <Save />
                {t('ui.stacks.saveOnly')}
              </Button>
              <Button
                disabled={busy || !validStackName(name) || !manualVars || !yaml.trim()}
                onClick={() => submitManual(true)}
              >
                <Rocket />
                {t('ui.stacks.createAndDeploy')}
              </Button>
            </div>
          ) : mode === 'git' ? (
            <Button
              disabled={busy || !validStackName(gitName) || !selectedRepoId || !gitVars || !validBinding(gitSource)}
              onClick={submitGit}
            >
              <GitBranch />
              {t(gitDeployNow ? 'ui.stacks.createAndDeploy' : 'ui.common.create')}
            </Button>
          ) : (
            <Button disabled={busy || !validStackName(existingName) || !existingDir.trim()} onClick={submitExisting}>
              <FolderSearch />
              {t('ui.stacks.addExistingDir')}
            </Button>
          )
        }
      />

      {mode === 'manual' && (
        <PageContent bleed className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
          <div className="grid shrink-0 gap-3 rounded-lg border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
            <StackNameField value={name} onChange={setName} />
            <StackPaths
              envId={envId}
              isLocal={isLocal}
              directory={directory}
              file={file}
              setDirectory={setDirectory}
              setFile={setFile}
            />
            <div className="grid gap-1.5 text-sm">
              <span className="flex items-center gap-1 text-muted-foreground">
                <Sparkles className="size-3.5" />
                {t('ui.stacks.starterTemplate')}
              </span>
              <FilterSelect
                size="default"
                label={t('ui.stacks.starterTemplate')}
                value=""
                onValueChange={applyTemplate}
                options={[
                  { value: '', label: t('ui.stacks.chooseTemplate') },
                  { value: 'nginx', label: 'Nginx' },
                  { value: 'web_postgres', label: 'Web + PostgreSQL' },
                  { value: 'redis_cache', label: 'Redis' },
                ]}
              />
            </div>
          </div>

          <ComposeWorkbench
            envId={envId}
            filePath={file.trim() || 'docker-compose.yml'}
            yaml={yaml}
            onYamlChange={setYaml}
            envDraft={envDraft}
            onEnvChange={setEnvDraft}
            yamlError={create.variables?.compose_yaml === yaml ? create.error : null}
            readOnly={busy}
          />
        </PageContent>
      )}

      {mode === 'git' && (
        <PageContent className="space-y-4">
          {repos.error && <QueryErrorAlert compact error={repos.error} onRetry={repos.refetch} />}
          <div className="grid gap-4 lg:grid-cols-2">
            <fieldset disabled={busy} className="space-y-4 rounded-lg border bg-card p-4 text-sm">
              <StackNameField value={gitName} onChange={setGitName} />
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between">
                  <span>{t('ui.gitops.repository')}</span>
                  <button
                    type="button"
                    className="cursor-pointer text-xs text-primary hover:underline"
                    onClick={() => navigate(APP_PATHS.gitops)}
                  >
                    {t('ui.gitops.repositories')}
                  </button>
                </div>
                <FilterSelect
                  size="default"
                  className="w-full"
                  label={t('ui.gitops.repository')}
                  value={selectedRepoId}
                  onValueChange={(value) => {
                    setRepoId(value)
                    const repo = repos.data?.find((r) => r.id === value)
                    if (repo?.default_branch) setGitSource((prev) => ({ ...prev, branch: repo.default_branch }))
                  }}
                  options={(repos.data ?? []).map((repo) => ({ value: repo.id, label: repo.name }))}
                />
              </div>
              <GitSourceFields source={gitSource} onChange={setGitSource} />
              <label className="grid gap-1.5">
                {t('ui.stacks.directory')}
                <MonoInput
                  placeholder={t('ui.common.default')}
                  value={gitDir}
                  onChange={(e) => setGitDir(e.target.value)}
                />
              </label>
              <label className="flex items-center justify-between rounded-md border px-3 py-2.5">
                <span>{t('ui.stacks.deploy')}</span>
                <Switch checked={gitDeployNow} onCheckedChange={setGitDeployNow} />
              </label>
            </fieldset>

            <div className="flex min-h-80 flex-col gap-2 rounded-lg border bg-card p-4">
              <h3 className="text-sm font-semibold">{t('ui.stacks.env')}</h3>
              <fieldset disabled={busy} className="min-h-0 flex-1">
                <EnvEditor draft={gitEnvDraft} onChange={setGitEnvDraft} fill />
              </fieldset>
            </div>
          </div>
        </PageContent>
      )}

      {mode === 'existing' && (
        <PageContent className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <fieldset disabled={busy} className="space-y-4 rounded-lg border bg-card p-4 text-sm">
              <p className="text-xs leading-5 text-muted-foreground">{t('ui.stacks.existingDirDesc')}</p>
              <StackPaths
                adopting
                envId={envId}
                isLocal={isLocal}
                directory={existingDir}
                file={existingFile}
                setDirectory={setExistingDir}
                setFile={setExistingFile}
              />
              <Button
                type="button"
                variant="outline"
                disabled={previewDir.isPending || !existingDir.trim()}
                onClick={runPreview}
              >
                <FolderSearch />
                {t('ui.stacks.probeDir')}
              </Button>
              {previewDir.isError && <QueryErrorAlert compact error={previewDir.error} />}
              <StackNameField value={existingName} onChange={setExistingName} />
              {preview && (
                <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{t('ui.stacks.servicesCount')}</span>
                    <span className="tabular-nums">{preview.services.length}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {preview.services.map((svc) => (
                      <span key={svc} className="rounded bg-muted px-2 py-0.5 font-mono">
                        {svc}
                      </span>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-muted-foreground">
                    <Checkbox checked={preview.env_count > 0} disabled />
                    <span>.env ({preview.env_count})</span>
                  </label>
                </div>
              )}
            </fieldset>

            <div className="flex min-h-96 flex-col gap-2 rounded-lg border bg-card p-4">
              <h3 className="text-sm font-semibold">{preview?.compose_file || existingFile || 'docker-compose.yml'}</h3>
              <ComposeEditor value={preview?.compose_yaml ?? ''} onChange={() => {}} readOnly />
            </div>
          </div>
        </PageContent>
      )}

      {operation.task && (
        <DeploymentDialog
          key={operation.task.id}
          task={operation.task}
          close={() => operation.setOpen(false)}
          edit={() => operation.setOpen(false)}
          select={operation.select}
        />
      )}
    </PageShell>
  )
}
