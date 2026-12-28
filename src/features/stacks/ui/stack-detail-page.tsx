import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { usePageIntent } from '@/shared/hooks/use-page-intent'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { detailSource } from '@/shared/lib/workspace-nav'
import { useCopyState } from '@/shared/lib/clipboard'
import { TemplateIcon } from '@/shared/lib/resource-icons'
import { useIsMutating, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Check, Copy, FileDiff, Folder, GitBranch, RefreshCw, Save } from 'lucide-react'
import {
  useComposeCli,
  useStackDetail,
  useUpdateStack,
  useStackDrift,
  useReloadStack,
} from '@/features/stacks/api/use-stacks'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { resolveEnv, sourceLabels, type EnvDraft } from '@/features/stacks/model/env-vars'
import { StackUpdateDialogs } from '@/features/stacks/ui/stack-updates'
import { useStackUpdates } from '@/features/stacks/api/use-stack-updates'
import { StackActions, StackStatus } from '@/features/stacks/ui/stack-actions'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import { ComposeEditor, EnvEditor } from '@/features/stacks/ui/stack-editors'
import { GitStackStatus } from '@/features/stacks/ui/git-stack-status'
import { GitSyncBar } from '@/features/stacks/ui/git-sync-bar'
import { StackLogs } from '@/features/stacks/ui/stack-logs'
import { useContainerAction } from '@/features/containers/api/use-containers'
import { StackChanges } from '@/features/stacks/ui/stack-changes'
import { StackServices } from '@/features/stacks/ui/stack-services'
import { qk } from '@/shared/api/query-keys'
import { environmentPath } from '@/shared/lib/app-router'
import { getErrorCode, getErrorDescription, getErrorMessage } from '@/shared/lib/errors'
import { ConfirmDialog, EntityHero, PageShell, PageContent, toast } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { UnsavedChanges } from '@/shared/components/app-router'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/shared/components/tabs'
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
  const Source = stack.source_type === 'git' ? GitBranch : stack.source_type === 'appstore' ? TemplateIcon : Folder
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

export function StackDetailPage({ envId, stackId }: { envId: string; stackId: string }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const detail = useStackDetail(envId, stackId)
  const cli = useComposeCli(envId)
  const cliMissing = getErrorCode(cli.error) === 'stack.compose_cli_missing'
  const cliErrorDetail = cli.error ? getErrorDescription(cli.error) : undefined
  const operation = useStackOperation(envId)
  const updates = useStackUpdates(envId)
  const stack = detail.data?.summary
  const diskManaged = stack?.source_type === 'manual' || stack?.source_type === 'adopted'
  const drift = useStackDrift(envId, stackId, diskManaged)
  const reload = useReloadStack(envId, stackId)
  const [confirmReload, setConfirmReload] = useState(false)
  const { copied, copy } = useCopyState()
  const changedFiles = [drift.data?.compose_drifted && stack?.compose_file, drift.data?.env_drifted && '.env']
    .filter(Boolean)
    .join(' / ')
  const reloadDisk = () =>
    reload.mutate(undefined, {
      onSuccess: () => {
        setCompose(undefined)
        setEnv(undefined)
      },
    })
  const params = usePageParams()
  const [intent, setIntent] = useState<{ service: string; container: string }>()
  usePageIntent('update', (service) => setIntent({ service, container: params.get('container') ?? '' }))
  const source = detailSource(envId, params, 'stack')
  const back = () => navigate(source?.path ?? environmentPath(envId, 'stacks'))
  const initial = params.get('tab')
  const [compare, setCompare] = useState(false)
  const [compose, setCompose] = useState<string>()
  const [env, setEnv] = useState<EnvDraft>()
  const update = useUpdateStack(envId, stackId)
  const service = useContainerAction(envId)
  const syncing = useIsMutating({ mutationKey: qk.gitBindings(envId) }) > 0
  const powerPending = useIsMutating({ mutationKey: qk.stackDetail(envId, stackId) }) > 0
  const busy = reload.isPending || update.isPending || operation.busy || powerPending || service.isPending || syncing
  const isGit = stack?.source_type === 'git'
  // GitSyncBar keeps this binding current while its tab is mounted.
  const { data: binding } = useQuery({
    queryKey: qk.gitBinding(envId, stackId),
    queryFn: () => commands.getGitStackBinding(envId, stackId),
    enabled: false,
  })
  const defaultTab =
    initial === 'logs' || initial === 'env' || initial === 'services' || (initial === 'git' && isGit)
      ? initial
      : 'compose'
  const [selectedTab, setSelectedTab] = useState<string>()
  const tab = selectedTab === 'git' && !isGit ? 'compose' : (selectedTab ?? defaultTab)
  const editing = tab === 'compose' || tab === 'env'
  const file = tab === 'compose' ? stack?.compose_file : tab === 'env' ? '.env' : undefined
  const directory = file ? stack?.working_dir.replace(/\/$/, '') : stack?.working_dir
  const path = file ? `${directory}/${file}` : directory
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
      setSelectedTab('compose')
      toast.error(t('backend.errors.stack.compose_yaml_invalid.message'))
      return
    }
    if (!vars) {
      setSelectedTab('env')
      return
    }
    const config = { compose_yaml: yaml, env_vars: vars }
    try {
      if (deploy) {
        const result = await operation.run(stack, { kind: 'up', config })?.ready
        if (!result) return
        if (!result.started) throw result.error
      } else {
        await update.mutateAsync(config)
        toast.success(t('ui.stacks.saved'))
      }
      setCompose(undefined)
      setEnv(undefined)
      leave?.()
    } catch (error) {
      const code = getErrorCode(error)
      if (code === 'stack.compose_yaml_invalid' || code === 'stack.config_invalid') setSelectedTab('compose')
      if (code === 'stack.env_invalid' || code === 'stack.unset_variables') setSelectedTab('env')
    }
  }
  return (
    <PageShell>
      {changed && <UnsavedChanges busy={busy} onSave={(leave) => void save(false, leave)} />}
      <Tabs value={tab} onValueChange={setSelectedTab} className="@container min-h-0 flex-1 gap-0">
        <EntityHero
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
                  <Folder className="size-3.5 shrink-0 text-muted-foreground/80" />
                  <span className="flex min-w-0 font-mono select-text" title={path}>
                    <span className="truncate">{directory}</span>
                    {file && <span className="max-w-full shrink-0 truncate text-foreground">/{file}</span>}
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
                {diskManaged && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t('ui.common.refresh')}
                    title={t('ui.common.refresh')}
                    disabled={busy || drift.isFetching || detail.isFetching}
                    onClick={() => {
                      void detail.refetch()
                      void drift.refetch()
                    }}
                  >
                    <RefreshCw className={drift.isFetching || detail.isFetching ? 'animate-spin' : undefined} />
                  </Button>
                )}
                <StackActions
                  stack={stack}
                  operation={operation}
                  containers={detail.data?.containers ?? []}
                  updates={updates}
                  disabled={busy}
                  composeAvailable={!cliMissing}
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
                  {(['compose', 'env'] as const).map((tab) => (
                    <TabsTrigger disabled={!stack} key={tab} value={tab} className="px-0">
                      {t(`ui.stacks.${tab}`)}
                      {dirty[tab] && (
                        <span className="size-1.5 rounded-full bg-amber-500" title={t('ui.common.unsaved')} />
                      )}
                    </TabsTrigger>
                  ))}
                  <TabsTrigger disabled={!stack} value="services" className="px-0" title={t('ui.stacks.services')}>
                    {t('ui.workspace.tabContainers')}
                  </TabsTrigger>
                  <TabsTrigger disabled={!stack || cliMissing} value="logs" className="px-0">
                    {t('ui.containers.logs')}
                  </TabsTrigger>
                  {isGit && (
                    <TabsTrigger value="git" className="px-0">
                      {t('ui.stacks.gitSync')}
                    </TabsTrigger>
                  )}
                </TabsList>
                {(editing || changed) && (
                  <div className="ml-auto flex items-center gap-3 pb-1">
                    {changed && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => (vars ? setCompare(true) : setSelectedTab('env'))}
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
        {stack && cli.error && (
          <div role="alert" className="mx-4 mt-2 flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
            <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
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
        {diskManaged && drift.error && (
          <QueryErrorAlert compact className="px-4 py-2" error={drift.error} onRetry={drift.refetch} />
        )}
        {diskManaged && changedFiles && (
          <div
            role="status"
            className="mx-4 mt-2 flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs"
          >
            <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {drift.data?.compose_exists
                ? t('ui.stacks.drift', { files: changedFiles })
                : t('backend.errors.stack.compose_file_missing.message')}
            </span>
            {drift.data?.compose_exists && (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => (changed ? setConfirmReload(true) : reloadDisk())}
              >
                {t('ui.stacks.reloadDisk')}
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
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setEnv({ vars: [...vars, ...missing] })
                setSelectedTab('env')
              }}
            >
              {t('ui.stacks.addRuntimeVars')}
            </Button>
          </div>
        )}
        <PageContent bleed loading={detail.isPending}>
          {detail.data && stack && (
            <>
              <TabsContent value="services" className="overflow-auto p-5">
                <StackServices
                  detail={detail.data}
                  action={service}
                  busy={busy}
                  run={operation.run}
                  updates={updates}
                  onUpdate={(service) => updates.setTarget({ stack, service })}
                  composeBusy={busy || cliMissing || changed}
                />
              </TabsContent>
              <TabsContent value="compose" className="flex min-h-0 flex-col overflow-hidden p-4">
                <ComposeEditor
                  value={yaml}
                  error={update.variables?.compose_yaml === yaml ? update.error : null}
                  onChange={setCompose}
                  readOnly={busy}
                />
              </TabsContent>
              <TabsContent value="env" className="min-h-0 overflow-hidden p-4">
                <fieldset className="h-full min-w-0" disabled={busy}>
                  <EnvEditor draft={draft} onChange={setEnv} fill />
                </fieldset>
              </TabsContent>
              <TabsContent value="logs" className="min-h-0 overflow-hidden">
                {!cli.isPending && !cliMissing && <StackLogs detail={detail.data} />}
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
      <ConfirmDialog
        open={confirmReload}
        onOpenChange={setConfirmReload}
        destructive
        title={t('ui.stacks.reloadDisk')}
        description={t('ui.stacks.reloadWarning')}
        confirmText={t('ui.common.reload')}
        onConfirm={reloadDisk}
      />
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
        disabled={busy || cliMissing || changed || binding?.last_sync_status === 'deploying'}
        intent={intent && stack ? { stack, ...intent } : undefined}
        clearIntent={() => setIntent(undefined)}
      />
    </PageShell>
  )
}
