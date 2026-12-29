import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useIsMutating, useQuery } from '@tanstack/react-query'
import {
  Activity,
  AlertTriangle,
  Check,
  Compass,
  Copy,
  FileDiff,
  Folder,
  FolderSearch,
  GitBranch,
  RefreshCw,
  Save,
} from 'lucide-react'
import { useContainerAction } from '@/features/containers/api/use-containers'
import { useInlineStats } from '@/features/containers/api/use-inline-stats'
import { useRestartCounts } from '@/features/containers/api/use-restart-counts'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { useStackUpdates } from '@/features/stacks/api/use-stack-updates'
import { useComposeCli, useRegisterStackDir, useStackDetail, useUpdateStack } from '@/features/stacks/api/use-stacks'
import { resolveEnv, sourceLabels, type EnvDraft } from '@/features/stacks/model/env-vars'
import { ComposeWorkbench } from '@/features/stacks/ui/compose-workbench'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import { GitStackStatus } from '@/features/stacks/ui/git-stack-status'
import { GitSyncBar } from '@/features/stacks/ui/git-sync-bar'
import { StackActions, StackStatus } from '@/features/stacks/ui/stack-actions'
import { StackChanges } from '@/features/stacks/ui/stack-changes'
import { StackPaths } from '@/features/stacks/ui/stack-editors'
import { StackLogs } from '@/features/stacks/ui/stack-logs'
import { StackPorts } from '@/features/stacks/ui/stack-ports'
import { StackServices } from '@/features/stacks/ui/stack-services'
import { StackUpdateDialogs } from '@/features/stacks/ui/stack-updates'
import { qk } from '@/shared/api/query-keys'
import { EntityHero, PageContent, PageShell, toast } from '@/shared/components'
import { UnsavedChanges } from '@/shared/components/app-router'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/tabs'
import { usePageIntent } from '@/shared/hooks/use-page-intent'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath } from '@/shared/lib/app-router'
import { useCopyState } from '@/shared/lib/clipboard'
import { getErrorCode, getErrorDescription, getErrorMessage } from '@/shared/lib/errors'
import { formatMetric } from '@/shared/lib/format'
import { TemplateIcon } from '@/shared/lib/resource-icons'
import { detailSource } from '@/shared/lib/workspace-nav'
import { Button } from '@/shared/ui/button'
import { commands, type GitStackBinding, type StackSummary } from '@/types/app-bindings'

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
  if (stack.source_type === 'git' && binding) {
    return (
      <button
        type="button"
        className="max-w-52 min-w-0 cursor-pointer truncate [&>span]:max-w-full"
        title={binding.repository_name}
        onClick={onOpenGit}
      >
        <GitStackStatus binding={binding} />
      </button>
    )
  }
  const Source =
    stack.source_type === 'git'
      ? GitBranch
      : stack.source_type === 'appstore'
        ? TemplateIcon
        : stack.source_type === 'discovered'
          ? Compass
          : Folder
  let origin = ''
  if (stack.source_type === 'appstore' && stack.source_meta && typeof stack.source_meta === 'object') {
    const { source_id, app_key, version } = stack.source_meta as Record<string, unknown>
    const source = [source_id, app_key].filter((value) => typeof value === 'string' && value).join('/')
    const release = typeof version === 'string' ? version : ''
    origin = [source, release].filter(Boolean).join(' ')
  }
  return (
    <span
      className="inline-flex max-w-72 items-center gap-1.5 rounded-md border border-border/70 bg-muted/45 px-2 py-0.5 text-xs text-muted-foreground"
      title={origin || undefined}
    >
      <Source className="size-3 shrink-0" />
      <span className="shrink-0">{t(sourceLabels[stack.source_type])}</span>
      {origin && (
        <>
          <span aria-hidden className="text-border">
            ·
          </span>
          <span className="truncate font-mono text-foreground/85 tabular-nums">{origin}</span>
        </>
      )}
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
  const { copied, copy } = useCopyState()

  const params = usePageParams()
  const [intent, setIntent] = useState<{ service: string; container: string }>()
  usePageIntent('update', (service) => setIntent({ service, container: params.get('container') ?? '' }))
  const source = detailSource(envId, params, 'stack')
  const back = () => navigate(source?.path ?? environmentPath(envId, 'stacks'))

  const initial = params.get('tab')
  const [compare, setCompare] = useState(false)
  const [compose, setCompose] = useState<string>()
  const [env, setEnv] = useState<EnvDraft>()
  const [showLiveStats, setShowLiveStats] = useState(false)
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

  const containers = useMemo(() => detail.data?.containers ?? [], [detail.data?.containers])
  const containerIds = useMemo(() => containers.map((c) => c.id), [containers])
  const stats = useInlineStats(envId, containers, containerIds, tab === 'overview' && showLiveStats)
  const restartCounts = useRestartCounts(envId, containers, containerIds, tab === 'overview')

  const totalCpu = useMemo(() => {
    if (!stats?.size) return null
    let sum = 0
    let any = false
    for (const item of stats.values()) {
      if (item.cpu_percent != null) {
        sum += item.cpu_percent
        any = true
      }
    }
    return any ? sum : null
  }, [stats])

  const directory = stack?.working_dir.replace(/\/$/, '') ?? ''
  const file = stack?.compose_file ?? ''
  const path = directory && file ? `${directory}/${file}` : directory

  const draft = env ?? { vars: detail.data?.env_vars ?? [] }
  const { vars } = resolveEnv(draft)
  const missing = detail.data?.missing_env_vars.filter((entry) => !vars?.some((v) => v.key === entry.key)) ?? []
  const yaml = compose ?? detail.data?.compose_yaml ?? ''
  const dirty = {
    compose: compose !== undefined && yaml !== detail.data?.compose_yaml,
    env: !!env && JSON.stringify(vars) !== JSON.stringify(detail.data?.env_vars),
  }
  const changed = dirty.compose || dirty.env

  const retry = changed
    ? operation.current?.deployment.saving &&
      !operation.current.deployment.saved &&
      operation.current.deployment.stackId === stackId &&
      vars &&
      yaml.trim()
      ? () => void save(true)
      : undefined
    : undefined

  async function save(deploy = false, leave?: () => void) {
    if (!stack || !changed || busy) return
    if (!yaml.trim()) {
      setSelectedTab('editor')
      toast.error(t('backend.errors.stack.compose_yaml_invalid.message'))
      return
    }
    if (!vars) {
      setSelectedTab('editor')
      return
    }
    const config = { compose_yaml: yaml, env_vars: vars }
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
      setCompose(undefined)
      setEnv(undefined)
      leave?.()
    } catch (error) {
      const code = getErrorCode(error)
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

  return (
    <PageShell>
      {changed && <UnsavedChanges busy={busy} onSave={(leave) => void save(false, leave)} />}
      <Tabs value={tab} onValueChange={setSelectedTab} className="@container min-h-0 flex-1 gap-0">
        <EntityHero
          onBack={back}
          title={stack?.name ?? stackId}
          status={
            stack && (
              <>
                <StackStatus stack={stack} showSource={false} />
                <StackOriginBadge stack={stack} binding={binding} onOpenGit={() => setSelectedTab('git')} />
              </>
            )
          }
          meta={
            detail.isPending ? (
              <span aria-hidden className="h-4" />
            ) : (
              stack && (
                <>
                  <span className="flex min-w-0 font-mono select-text" title={path || undefined}>
                    {directory ? (
                      <>
                        <span className="truncate">{directory}</span>
                        {file && <span className="max-w-full shrink-0 truncate text-foreground">/{file}</span>}
                      </>
                    ) : (
                      <span className="text-muted-foreground">{t('ui.stacks.noHostDir')}</span>
                    )}
                  </span>
                  {path && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('ui.common.copy')}
                      title={t('ui.common.copy')}
                      className="size-5 shrink-0 text-muted-foreground/75 hover:text-foreground"
                      onClick={() => void copy(path)}
                    >
                      {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
                    </Button>
                  )}
                  {cli.data && !cli.error && (
                    <span className="ml-auto hidden shrink-0 font-mono text-muted-foreground/75 @xl:inline">
                      {cli.data.binary} {cli.data.version}
                    </span>
                  )}
                </>
              )
            )
          }
          actions={
            stack && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('ui.common.refresh')}
                  title={t('ui.common.refresh')}
                  disabled={busy || detail.isFetching}
                  onClick={() => void detail.refetch()}
                >
                  <RefreshCw className={detail.isFetching ? 'animate-spin' : undefined} />
                </Button>
                <StackActions
                  stack={stack}
                  operation={operation}
                  containers={containers}
                  updates={updates}
                  disabled={busy}
                  composeAvailable={!cliMissing && editable}
                  onDeleted={back}
                  onSaveAndDeploy={changed ? () => void save(true) : undefined}
                />
              </div>
            )
          }
          tabs={
            (detail.isPending || stack) && (
              <div className="flex w-full min-w-0 flex-wrap-reverse items-center justify-between gap-x-3 gap-y-2">
                <TabsList variant="line" className="gap-4">
                  <TabsTrigger disabled={!stack} value="overview" className="px-0">
                    {t('ui.stacks.tabOverview')}
                  </TabsTrigger>
                  <TabsTrigger disabled={!stack} value="editor" className="px-0">
                    {t('ui.stacks.tabEditor')}
                    {changed && <span className="size-1.5 rounded-full bg-amber-500" title={t('ui.common.unsaved')} />}
                  </TabsTrigger>
                  <TabsTrigger disabled={!stack || cliMissing || !editable} value="logs" className="px-0">
                    {t('ui.containers.logs')}
                  </TabsTrigger>
                  {isGit && (
                    <TabsTrigger value="git" className="px-0">
                      {t('ui.stacks.gitSync')}
                    </TabsTrigger>
                  )}
                </TabsList>
                {(editing || changed) && editable && (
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
                      disabled={busy || !changed}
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

        {detail.error && (
          <QueryErrorAlert compact className="px-4 py-2" error={detail.error} onRetry={detail.refetch} />
        )}

        {stack && hasHostShell && cli.error && (
          <div role="alert" className="mx-4 mt-2 flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
            <AlertTriangle className="size-4 shrink-0 text-warning-foreground" aria-hidden />
            <div className="min-w-0 flex-1 text-xs leading-5">
              <p className="wrap-anywhere text-muted-foreground">
                <strong className="font-semibold text-foreground">
                  {t(cliMissing ? 'ui.stacks.composeMissing' : 'ui.stacks.composeCheckFailed')}
                </strong>{' '}
                {getErrorMessage(cli.error)}
              </p>
              {cliErrorDetail && <p className="wrap-anywhere text-muted-foreground select-text">{cliErrorDetail}</p>}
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

        {stack && diskStatus !== 'ready' && (
          <div
            role="status"
            className="mx-4 mt-2 flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-xs"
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

        {editing && missing.length > 0 && vars && (
          <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <div>
              <p className="font-semibold tabular-nums">
                {t('ui.stacks.missingRuntimeVars', { count: missing.length })}
              </p>
              <p className="text-xs text-muted-foreground">{t('ui.stacks.runtimeHint')}</p>
            </div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEnv({ vars: [...vars, ...missing] })}>
              {t('ui.stacks.addRuntimeVars')}
            </Button>
          </div>
        )}

        <PageContent bleed loading={detail.isPending}>
          {detail.data && stack && (
            <>
              <TabsContent value="overview" className="space-y-4 overflow-auto p-5">
                {/* Summary strip */}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-card px-4 py-3 text-xs">
                  <div className="flex items-baseline gap-2">
                    <span className="text-muted-foreground">{t('ui.stacks.servicesCount')}</span>
                    <strong className="text-sm font-semibold tabular-nums">{detail.data.services.length}</strong>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-muted-foreground">{t('ui.stacks.colContainers')}</span>
                    <strong className="text-sm font-semibold tabular-nums">
                      {stack.running_containers}/{stack.total_containers}
                    </strong>
                  </div>
                  {showLiveStats && (
                    <div className="flex items-baseline gap-2">
                      <span className="text-muted-foreground">CPU</span>
                      <strong className="text-sm font-semibold tabular-nums">{formatMetric(totalCpu, '%')}</strong>
                    </div>
                  )}
                  {stack.ports.length > 0 && (
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 text-muted-foreground">{t('ui.containers.colPorts')}</span>
                      <StackPorts ports={stack.ports} environment={environment} />
                    </div>
                  )}
                  <div className="ml-auto flex items-center gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant={showLiveStats ? 'secondary' : 'outline'}
                      aria-pressed={showLiveStats}
                      onClick={() => setShowLiveStats((v) => !v)}
                    >
                      <Activity className="size-3.5" />
                      {t('ui.workbench.inline')}
                    </Button>
                  </div>
                </div>

                <StackServices
                  detail={detail.data}
                  action={service}
                  busy={busy}
                  run={operation.run}
                  updates={updates}
                  onUpdate={(svc) => updates.setTarget({ stack, service: svc })}
                  composeBusy={busy || cliMissing || changed || !editable}
                  stats={stats}
                  restartCounts={restartCounts}
                  showLiveStats={showLiveStats}
                />
              </TabsContent>

              <TabsContent value="editor" className="flex min-h-0 flex-col overflow-hidden p-4">
                {editable ? (
                  <ComposeWorkbench
                    envId={envId}
                    stackId={stack.id}
                    yaml={yaml}
                    onYamlChange={setCompose}
                    envDraft={draft}
                    onEnvChange={setEnv}
                    yamlError={update.variables?.compose_yaml === yaml ? update.error : null}
                    readOnly={busy}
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
                <TabsContent value="git" keepMounted className="min-h-0 overflow-auto p-5">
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
          <StackPaths adopting directory={bindDir} file={bindFile} setDirectory={setBindDir} setFile={setBindFile} />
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
