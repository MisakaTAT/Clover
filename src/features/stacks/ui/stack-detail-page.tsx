import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useIsMutating, useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  Compass,
  FileCode2,
  FileDiff,
  FileText,
  Folder,
  FolderSearch,
  GitBranch,
  Layers,
  RefreshCw,
  Save,
} from 'lucide-react'
import { useContainerAction } from '@/features/containers/api/use-containers'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { useStackUpdates } from '@/features/stacks/api/use-stack-updates'
import { useComposeCli, useRegisterStackDir, useStackDetail, useUpdateStack } from '@/features/stacks/api/use-stacks'
import { resolveEnv, sourceLabels, type EnvDraft } from '@/features/stacks/model/env-vars'
import { ComposeWorkbench } from '@/features/stacks/ui/compose-workbench'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import { GitSyncBar } from '@/features/stacks/ui/git-sync-bar'
import { StackActions, StackStatus } from '@/features/stacks/ui/stack-actions'
import { StackChanges } from '@/features/stacks/ui/stack-changes'
import { StackPaths } from '@/features/stacks/ui/stack-editors'
import { StackLogs } from '@/features/stacks/ui/stack-logs'
import { StackServices } from '@/features/stacks/ui/stack-services'
import { useStackServicesTable } from '@/features/stacks/ui/use-stack-services-table'
import { StackUpdateDialogs } from '@/features/stacks/ui/stack-updates'
import { qk } from '@/shared/api/query-keys'
import { EntityHero, PageContent, PageShell, RefreshButton, toast } from '@/shared/components'
import { UnsavedChanges } from '@/shared/components/app-router'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/tabs'
import { usePageIntent } from '@/shared/hooks/use-page-intent'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { getErrorCode, getErrorDescription, getErrorMessage } from '@/shared/lib/errors'
import { TemplateIcon } from '@/shared/lib/resource-icons'
import { detailSource } from '@/shared/lib/workspace-nav'
import { Button } from '@/shared/ui/button'
import { commands, type GitStackBinding, type StackDetail, type StackSummary } from '@/types/app-bindings'

function StackOriginBadge({
  stack,
  binding,
  onOpenGit,
}: {
  stack: StackSummary
  binding?: GitStackBinding | null
  onOpenGit: () => void
}) {
  const { t } = useTranslation()
  const Source =
    stack.source_type === 'git'
      ? GitBranch
      : stack.source_type === 'appstore'
        ? TemplateIcon
        : stack.source_type === 'discovered'
          ? Compass
          : Folder
  let origin = ''
  if (stack.source_type === 'git' && binding) {
    origin = [binding.repository_name, binding.branch].filter(Boolean).join(' / ')
  } else if (stack.source_type === 'appstore' && stack.source_meta && typeof stack.source_meta === 'object') {
    const { source_id, app_key, version } = stack.source_meta as Record<string, unknown>
    const source = [source_id, app_key].filter((value) => typeof value === 'string' && value).join('/')
    const release = typeof version === 'string' ? version : ''
    origin = [source, release].filter(Boolean).join(' ')
  }
  const content = (
    <>
      <Source className="size-3.5 shrink-0" aria-hidden />
      <span className="shrink-0">{t(sourceLabels[stack.source_type])}</span>
      {origin && (
        <>
          <span aria-hidden className="text-border">
            ·
          </span>
          <span className="truncate font-mono text-foreground/85 tabular-nums">{origin}</span>
        </>
      )}
    </>
  )
  const className = 'inline-flex max-w-72 items-center gap-1 text-xs leading-none text-muted-foreground'
  if (stack.source_type === 'git' && binding) {
    return (
      <button
        type="button"
        className={`${className} cursor-pointer rounded px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground`}
        title={origin || undefined}
        onClick={onOpenGit}
      >
        {content}
      </button>
    )
  }
  return (
    <span className={className} title={origin || undefined}>
      {content}
    </span>
  )
}

export function StackDetailPage({
  environment,
  envId,
  stackId,
}: {
  environment: Environment
  envId: string
  stackId: string
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const detail = useStackDetail(envId, stackId)
  const hasHostShell = environment.capabilities.host_shell
  const cli = useComposeCli(envId, hasHostShell)
  const cliMissing = !hasHostShell || getErrorCode(cli.error) === 'stack.compose_cli_missing'
  const cliErrorDetail = cli.error ? getErrorDescription(cli.error) : undefined
  const operation = useStackOperation(envId)
  const updates = useStackUpdates(envId)
  const stack = detail.data?.summary
  const diskStatus = detail.data?.disk_status ?? 'ready'
  const editable = Boolean(stack?.editable && diskStatus === 'ready')

  const params = usePageParams()
  const [intent, setIntent] = useState<{ service: string; container: string }>()
  usePageIntent('update', (service) => setIntent({ service, container: params.get('container') ?? '' }))
  const source = detailSource(envId, params, 'stack')
  const back = () => navigate(source?.path ?? environmentPath(envId, 'stacks'))

  const initial = params.get('tab')
  const [compare, setCompare] = useState(false)
  const [edits, setEdits] = useState<{ base: StackDetail; yaml: string; env: EnvDraft; changed: boolean }>()
  const [conflict, setConflict] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [bindDirOpen, setBindDirOpen] = useState(false)
  const [bindDir, setBindDir] = useState('')
  const [bindFile, setBindFile] = useState('')
  const registerDir = useRegisterStackDir(envId)
  const update = useUpdateStack(envId, stackId)
  const service = useContainerAction(envId)
  const syncing = useIsMutating({ mutationKey: qk.gitBindings(envId) }) > 0
  const powerPending = useIsMutating({ mutationKey: qk.stackDetail(envId, stackId) }) > 0
  const busy =
    update.isPending || operation.busy || powerPending || service.isPending || syncing || registerDir.isPending
  const isGit = stack?.source_type === 'git'

  const { data: binding } = useQuery({
    queryKey: qk.gitBinding(envId, stackId),
    queryFn: () => commands.getGitStackBinding(envId, stackId),
    enabled: false,
  })

  const defaultTab =
    initial === 'logs' || initial === 'editor' || (initial === 'git' && isGit)
      ? initial
      : initial === 'compose' || initial === 'env'
        ? 'editor'
        : 'overview'
  const [selectedTab, setSelectedTab] = useState<string>()
  const tab = selectedTab === 'git' && !isGit ? 'overview' : (selectedTab ?? defaultTab)
  const editing = tab === 'editor'

  const serviceControls = useStackServicesTable()
  const containers = useMemo(() => detail.data?.containers ?? [], [detail.data?.containers])

  const directory = stack?.working_dir.replace(/\/$/, '') ?? ''
  const file = stack?.compose_file ?? ''
  const path = directory && file ? `${directory}/${file}` : directory

  // Keep both files and their version together across Git syncs and background refetches.
  const active = edits?.changed || edits?.base.config_version === detail.data?.config_version ? edits : undefined
  const base = active?.base ?? detail.data
  const draft = active?.env ?? { vars: base?.env_vars ?? [] }
  const { vars } = resolveEnv(draft)
  const missing = base?.missing_env_vars.filter((entry) => !vars?.some((v) => v.key === entry.key)) ?? []
  const yaml = active?.yaml ?? base?.compose_yaml ?? ''
  const changed = !!active?.changed
  const stale = changed && (conflict || base?.config_version !== detail.data?.config_version || !editable)
  const dirty = {
    compose: yaml !== detail.data?.compose_yaml,
    env: JSON.stringify(vars) !== JSON.stringify(detail.data?.env_vars),
  }

  function edit(nextYaml: string, nextEnv: EnvDraft) {
    if (!base || busy) return
    const reverted =
      nextYaml === base.compose_yaml && JSON.stringify(resolveEnv(nextEnv).vars) === JSON.stringify(base.env_vars)
    if (reverted) setConflict(false)
    setEdits(
      reverted && nextEnv.raw === undefined ? undefined : { base, yaml: nextYaml, env: nextEnv, changed: !reverted }
    )
  }

  async function reload() {
    const latest = await detail.refetch()
    if (latest.isSuccess && latest.data.disk_status === 'ready' && latest.data.config_version) {
      setEdits((current) => (current === edits ? undefined : current))
      setConflict(false)
      update.reset()
    }
  }

  const retry =
    changed && !stale
      ? operation.current?.deployment.saving &&
        !operation.current.deployment.saved &&
        operation.current.deployment.stackId === stackId &&
        vars &&
        yaml.trim()
        ? () => void save(true)
        : undefined
      : undefined

  async function save(deploy = false, leave?: () => void) {
    if (!stack || !changed || busy || !base?.config_version) return
    if (stale) {
      setSelectedTab('editor')
      return
    }
    if (!yaml.trim()) {
      setSelectedTab('editor')
      toast.error(t('backend.errors.stack.compose_yaml_invalid.message'))
      return
    }
    if (!vars) {
      setSelectedTab('editor')
      return
    }
    const config = { compose_yaml: yaml, env_vars: vars, expected_version: base.config_version }
    try {
      if (deploy) {
        const result = await operation.run(stack, { kind: 'up', config })?.ready
        if (!result) return
        if (!result.started) throw result.error
      } else {
        const saved = await update.mutateAsync(config)
        toast.success(t('ui.stacks.saved'))
        if (saved.summary.id !== stackId) {
          navigate(environmentPath(envId, 'stacks', saved.summary.id) + '?tab=editor', { replace: true })
        }
      }
      setEdits(undefined)
      setConflict(false)
      leave?.()
    } catch (error) {
      const code = getErrorCode(error)
      if (code === 'stack.config_conflict' || code === 'stack.rollback_failed') {
        setConflict(true)
        setSelectedTab('editor')
        void detail.refetch()
        return
      }
      if (
        code === 'stack.compose_yaml_invalid' ||
        code === 'stack.config_invalid' ||
        code === 'stack.env_invalid' ||
        code === 'stack.unset_variables'
      ) {
        setSelectedTab('editor')
      }
    }
  }

  function submitBindDir() {
    if (!stack || !bindDir.trim()) return
    registerDir.mutate(
      {
        project_name: stack.name,
        working_dir: bindDir.trim(),
        compose_file: bindFile.trim() || null,
      },
      {
        onSuccess: ({ summary }) => {
          setBindDirOpen(false)
          navigate(environmentPath(envId, 'stacks', summary.id), { replace: true })
        },
      }
    )
  }

  const showDetailError = Boolean(detail.error)
  const showCliError = Boolean(stack && hasHostShell && cli.error)
  const showDiskStatus = Boolean(stack && diskStatus !== 'ready')
  const showMissingVars = Boolean(editing && missing.length > 0 && vars)
  const hasBanner = stale || showDetailError || showCliError || showDiskStatus || showMissingVars
  const tabPadding = hasBanner ? 'px-4 pt-3 pb-4' : 'p-4'

  return (
    <PageShell>
      {changed && <UnsavedChanges busy={busy} onSave={(leave) => void save(false, leave)} />}
      <Tabs value={tab} onValueChange={setSelectedTab} className="@container min-h-0 flex-1 gap-0">
        <EntityHero
          title={stack?.name ?? stackId}
          status={
            stack && (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <StackStatus stack={stack} showSource={false} plain />
                <span aria-hidden className="text-xs leading-none text-muted-foreground/40">
                  ·
                </span>
                <StackOriginBadge stack={stack} binding={binding} onOpenGit={() => setSelectedTab('git')} />
              </span>
            )
          }
          actions={
            stack && (
              <>
                <StackActions
                  stack={stack}
                  operation={operation}
                  containers={containers}
                  updates={updates}
                  disabled={busy}
                  composeAvailable={!cliMissing && editable && !stale}
                  onDeleted={back}
                  onSaveAndDeploy={changed ? () => void save(true) : undefined}
                />
                <RefreshButton busy={busy || detail.isFetching} onClick={() => void detail.refetch()} />
              </>
            )
          }
          tabs={
            (detail.isPending || stack) && (
              <div className="flex w-full min-w-0 flex-wrap-reverse items-center justify-between gap-x-3 gap-y-2">
                <TabsList variant="line" className="gap-4">
                  <TabsTrigger
                    disabled={!stack}
                    value="overview"
                    className="px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0"
                  >
                    <Layers />
                    {t('ui.stacks.tabOverview')}
                  </TabsTrigger>
                  <TabsTrigger
                    disabled={!stack}
                    value="editor"
                    className="px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0"
                  >
                    <FileCode2 />
                    {t('ui.stacks.tabEditor')}
                    {changed && <span className="size-1.5 rounded-full bg-amber-500" title={t('ui.common.unsaved')} />}
                  </TabsTrigger>
                  {isGit && (
                    <TabsTrigger
                      value="git"
                      className="px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0"
                    >
                      <GitBranch />
                      {t('ui.stacks.gitSync')}
                    </TabsTrigger>
                  )}
                  <TabsTrigger
                    disabled={!stack || cliMissing || !editable}
                    value="logs"
                    className="px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0"
                  >
                    <FileText />
                    {t('ui.containers.logs')}
                  </TabsTrigger>
                </TabsList>
                {((editing && editable) || changed) && (
                  <div className="ml-auto flex items-center gap-2 pb-1">
                    {changed && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => (vars ? setCompare(true) : setSelectedTab('editor'))}
                      >
                        <FileDiff />
                        {t('ui.stacks.compare')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={changed ? 'default' : 'outline'}
                      disabled={busy || !changed || stale}
                      onClick={() => void save()}
                    >
                      <Save />
                      {t('ui.stacks.saveAll')}
                    </Button>
                  </div>
                )}
              </div>
            )
          }
        />

        {hasBanner && (
          <div className="flex flex-col gap-3 px-4 pt-4">
            {stale && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
                <AlertTriangle className="size-4 shrink-0 text-warning-foreground" aria-hidden />
                <span className="flex-1">{t('backend.errors.stack.config_conflict.message')}</span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy || detail.isFetching}
                  onClick={() => setConfirmReload(true)}
                >
                  <RefreshCw />
                  {t('ui.stacks.reloadDisk')}
                </Button>
              </div>
            )}
            {showDetailError && <QueryErrorAlert compact error={detail.error} onRetry={detail.refetch} />}

            {showCliError && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
                <AlertTriangle className="size-4 shrink-0 text-warning-foreground" aria-hidden />
                <div className="min-w-0 flex-1 text-xs leading-5">
                  <p className="wrap-anywhere text-muted-foreground">
                    <strong className="font-semibold text-foreground">
                      {t(cliMissing ? 'ui.stacks.composeMissing' : 'ui.stacks.composeCheckFailed')}
                    </strong>{' '}
                    {getErrorMessage(cli.error)}
                  </p>
                  {cliErrorDetail && (
                    <p className="wrap-anywhere text-muted-foreground select-text">{cliErrorDetail}</p>
                  )}
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={cli.isFetching}
                  onClick={() => void cli.refetch()}
                >
                  <RefreshCw className={cli.isFetching ? 'animate-spin' : undefined} />
                  {t('ui.stacks.recheckCompose')}
                </Button>
              </div>
            )}

            {showDiskStatus && stack && (
              <div
                role="status"
                className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-xs"
              >
                <span className="flex items-center gap-2 text-muted-foreground">
                  <AlertTriangle className="size-4 shrink-0 text-warning-foreground" aria-hidden />
                  {t(
                    diskStatus === 'read_only'
                      ? 'ui.stacks.diskReadOnly'
                      : diskStatus === 'missing_dir'
                        ? 'ui.stacks.diskMissingDir'
                        : 'backend.errors.stack.compose_file_missing.message'
                  )}
                </span>
                {hasHostShell && !stack.registered && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setBindDir(stack.working_dir)
                      setBindFile(stack.compose_file)
                      setBindDirOpen(true)
                    }}
                  >
                    <FolderSearch className="size-3.5" />
                    {t('ui.stacks.bindHostDir')}
                  </Button>
                )}
              </div>
            )}

            {showMissingVars && vars && (
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                <div>
                  <p className="font-semibold tabular-nums">
                    {t('ui.stacks.missingRuntimeVars', { count: missing.length })}
                  </p>
                  <p className="text-xs text-muted-foreground">{t('ui.stacks.runtimeHint')}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => edit(yaml, { vars: [...vars, ...missing] })}
                >
                  {t('ui.stacks.addRuntimeVars')}
                </Button>
              </div>
            )}
          </div>
        )}

        <PageContent bleed loading={detail.isPending}>
          {detail.data && stack && (
            <>
              <TabsContent value="overview" className={`flex min-h-0 flex-1 flex-col overflow-hidden ${tabPadding}`}>
                <StackServices
                  detail={detail.data}
                  controls={serviceControls}
                  action={service}
                  busy={busy}
                  run={operation.run}
                  updates={updates}
                  onUpdate={(svc) => updates.setTarget({ stack, service: svc })}
                  composeBusy={busy || cliMissing || changed || !editable}
                  active={tab === 'overview'}
                />
              </TabsContent>

              <TabsContent value="editor" className={`flex min-h-0 flex-col overflow-hidden ${tabPadding}`}>
                {editable || changed ? (
                  <ComposeWorkbench
                    envId={envId}
                    stackId={stack.id}
                    filePath={path}
                    yaml={yaml}
                    onYamlChange={(next) => edit(next, draft)}
                    envDraft={draft}
                    onEnvChange={(next) => edit(yaml, next)}
                    yamlError={update.variables?.compose_yaml === yaml ? update.error : null}
                    readOnly={busy || confirmReload || !base?.config_version}
                    canValidateCli={!cliMissing}
                  />
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-muted/15 p-8 text-center text-sm text-muted-foreground">
                    <p>
                      {t(
                        diskStatus === 'read_only'
                          ? 'ui.stacks.diskReadOnly'
                          : diskStatus === 'missing_dir'
                            ? 'ui.stacks.diskMissingDir'
                            : 'backend.errors.stack.compose_file_missing.message'
                      )}
                    </p>
                    {hasHostShell && !stack.registered && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setBindDir(stack.working_dir)
                          setBindFile(stack.compose_file)
                          setBindDirOpen(true)
                        }}
                      >
                        <FolderSearch />
                        {t('ui.stacks.bindHostDir')}
                      </Button>
                    )}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="logs" className="min-h-0 overflow-hidden">
                {!cli.isPending && !cliMissing && editable && <StackLogs detail={detail.data} />}
              </TabsContent>

              {isGit && (
                <TabsContent value="git" keepMounted className={`min-h-0 overflow-auto ${tabPadding}`}>
                  <GitSyncBar
                    disabled={changed || busy}
                    key={stackId}
                    envId={envId}
                    stackId={stackId}
                    stackName={stack.name}
                  />
                </TabsContent>
              )}
            </>
          )}
        </PageContent>
      </Tabs>

      {confirmReload && (
        <ConfirmDialog
          open
          onOpenChange={setConfirmReload}
          title={t('ui.stacks.reloadDisk')}
          description={t('ui.stacks.reloadDiscard')}
          confirmText={t('ui.common.discard')}
          destructive
          onConfirm={reload}
        />
      )}

      {compare && detail.data && vars && changed && (
        <StackChanges
          detail={detail.data}
          yaml={yaml}
          vars={vars}
          dirty={dirty}
          tab={tab}
          onClose={() => setCompare(false)}
        />
      )}

      {bindDirOpen && stack && (
        <StandardDialog
          open
          onOpenChange={setBindDirOpen}
          title={t('ui.stacks.bindHostDir')}
          icon={FolderSearch}
          widthClassName="w-[min(560px,95vw)]"
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setBindDirOpen(false)}>
                {t('ui.common.cancel')}
              </Button>
              <Button disabled={registerDir.isPending || !bindDir.trim()} onClick={submitBindDir}>
                {t('ui.common.confirm')}
              </Button>
            </div>
          }
        >
          <StackPaths
            adopting
            envId={envId}
            isLocal={environment.connection.kind === 'local'}
            directory={bindDir}
            file={bindFile}
            setDirectory={setBindDir}
            setFile={setBindFile}
          />
        </StandardDialog>
      )}

      {operation.task && (
        <DeploymentDialog
          key={operation.task.id}
          task={operation.task}
          close={() => operation.setOpen(false)}
          select={changed ? undefined : operation.select}
          retry={busy || cliMissing ? undefined : retry}
        />
      )}

      <StackUpdateDialogs
        updates={updates}
        operation={operation}
        disabled={busy || cliMissing || changed || !editable || binding?.last_sync_status === 'deploying'}
        intent={intent && stack ? { stack, ...intent } : undefined}
        clearIntent={() => setIntent(undefined)}
      />
    </PageShell>
  )
}
