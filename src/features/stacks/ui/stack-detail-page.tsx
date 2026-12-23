import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearch } from 'wouter'
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { Folder, Play, RotateCw, Save, Square } from 'lucide-react'
import { useComposeCli, useStackDetail, useUpdateStack } from '@/features/stacks/api/use-stacks'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { resolveEnv, type EnvDraft } from '@/features/stacks/model/env-vars'
import { StackActions, StackStatus } from '@/features/stacks/ui/stack-actions'
import { StackOpLogDrawer } from '@/features/stacks/ui/stack-op-log-drawer'
import { ComposeEditor, EnvEditor } from '@/features/stacks/ui/stack-editors'
import { GitSyncBar } from '@/features/stacks/ui/git-sync-bar'
import { StackLogs } from '@/features/stacks/ui/stack-logs'
import { useContainerAction } from '@/features/containers/api/use-containers'
import { ContainerStateBadge } from '@/features/containers/ui/container-state-badge'
import { qk } from '@/shared/api/query-keys'
import { environmentPath } from '@/shared/lib/app-router'
import { getErrorMessage } from '@/shared/lib/errors'
import { EntityHero, PageShell, PageContent, EmptyState, toast } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/shared/ui/tabs'
import type { GitStackBinding, StackDetail } from '@/types/app-bindings'

function Services({ detail }: { detail: StackDetail }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const qc = useQueryClient()
  const envId = detail.summary.environment_id
  const action = useContainerAction(envId)
  return (
    <div className="space-y-3">
      {!detail.containers.length && <EmptyState compact illustration="containers" title={t('ui.containers.empty')} />}
      {detail.containers.map((c) => {
        const running = c.state === 'running'
        const commands = [
          [running ? 'stop' : 'start', running ? Square : Play],
          ['restart', RotateCw],
        ] as const
        return (
          <article key={c.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <button
                  className="truncate font-semibold hover:text-primary hover:underline"
                  onClick={() => navigate(environmentPath(envId, 'containers', c.id))}
                >
                  {c.name}
                </button>
                <ContainerStateBadge state={c.state} plain />
              </div>
              <p className="truncate font-mono text-xs text-muted-foreground" title={c.image}>
                {c.image}
              </p>
              {c.ports && <p className="font-mono text-xs break-all">{c.ports}</p>}
            </div>
            <ButtonGroup aria-label={c.name}>
              {commands.map(([command, Icon]) => (
                <Button
                  key={command}
                  size="sm"
                  variant="outline"
                  disabled={action.isPending}
                  onClick={() =>
                    action.mutate(
                      { action: command, containerId: c.id },
                      { onSuccess: () => void qc.invalidateQueries({ queryKey: qk.stacks(envId) }) }
                    )
                  }
                >
                  <Icon />
                  {t(`ui.containers.${command}`)}
                </Button>
              ))}
            </ButtonGroup>
          </article>
        )
      })}
    </div>
  )
}

function AppOrigin({ meta }: { meta: unknown }) {
  if (!meta || typeof meta !== 'object') return null
  const { source_id, app_key, version } = meta as Record<string, unknown>
  const info = [source_id, app_key, version].filter((value) => typeof value === 'string').join(' · ')
  return info ? (
    <span className="truncate" title={info}>
      · {info}
    </span>
  ) : null
}

export function StackDetailPage({ envId, stackId }: { envId: string; stackId: string }) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const detail = useStackDetail(envId, stackId)
  const cli = useComposeCli(envId)
  const operation = useStackOperation(envId)
  const stack = detail.data?.summary
  const back = () => navigate(environmentPath(envId, 'stacks'))
  const initial = new URLSearchParams(useSearch()).get('tab')
  const [compose, setCompose] = useState<string>()
  const [env, setEnv] = useState<EnvDraft>()
  const update = useUpdateStack(envId, stackId)
  const isGit = stack?.source_type === 'git'
  // GitSyncBar keeps this binding current while its tab is mounted.
  const { data: binding } = useQuery<GitStackBinding>({ queryKey: qk.gitBinding(envId, stackId), queryFn: skipToken })
  const defaultTab =
    initial === 'logs' || initial === 'env' || initial === 'services' || (initial === 'git' && isGit)
      ? initial
      : 'compose'
  const [selectedTab, setSelectedTab] = useState<string>()
  const tab = selectedTab ?? defaultTab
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
  const disabled = !stack || update.isPending || !editing || !dirty[tab] || (tab === 'compose' ? !yaml.trim() : !vars)
  function save(redeploy: boolean) {
    if (!detail.data || !editing) return
    const env_vars = tab === 'env' ? vars : detail.data.env_vars
    if (!env_vars) return
    update.mutate(
      { compose_yaml: tab === 'compose' ? yaml : detail.data.compose_yaml, env_vars, redeploy },
      {
        onSuccess: () => {
          if (tab === 'compose') setCompose(undefined)
          else setEnv(undefined)
          toast.success(t('ui.stacks.saved'))
        },
      }
    )
  }
  return (
    <PageShell>
      <Tabs value={tab} onValueChange={setSelectedTab} className="@container min-h-0 flex-1 gap-0">
        <EntityHero
          backLabel={t('ui.nav.stacks')}
          onBack={back}
          title={stack?.name ?? stackId}
          status={stack && <StackStatus stack={stack} />}
          meta={
            detail.isPending ? (
              <span aria-hidden className="h-4" />
            ) : (
              stack && (
                <>
                  <Folder className="mr-2.5 ml-1 size-3.5 shrink-0" />
                  <span className="flex min-w-0 select-text" title={path}>
                    <span className="truncate">{directory}</span>
                    {file && <span className="max-w-full shrink-0 truncate text-foreground">/{file}</span>}
                  </span>
                  {stack.source_type === 'appstore' && <AppOrigin meta={stack.source_meta} />}
                  {isGit && binding?.branch && (
                    <span className="truncate" title={binding.branch}>
                      · {binding.branch}
                    </span>
                  )}
                  {cli.data && (
                    <span className="hidden shrink-0 @xl:inline">
                      · {cli.data.binary} {cli.data.version}
                    </span>
                  )}
                </>
              )
            )
          }
          actions={stack && <StackActions stack={stack} operation={operation} onDeleted={back} />}
          tabs={
            (detail.isPending || stack) && (
              <div className="flex w-full min-w-0 flex-wrap-reverse items-center justify-between gap-x-3 gap-y-2">
                <TabsList variant="line" className="pl-1">
                  {(['compose', 'env'] as const).map((tab) => (
                    <TabsTrigger disabled={!stack} key={tab} value={tab} className="first:border-l-0 first:pl-0">
                      {t(`ui.stacks.${tab}`)}
                      {dirty[tab] && (
                        <span className="size-1.5 rounded-full bg-amber-500" title={t('ui.stacks.dirty')} />
                      )}
                    </TabsTrigger>
                  ))}
                  <TabsTrigger disabled={!stack} value="services" title={t('ui.stacks.services')}>
                    {t('ui.workspace.tabContainers')}
                  </TabsTrigger>
                  <TabsTrigger disabled={!stack} value="logs">
                    {t('ui.containers.logs')}
                  </TabsTrigger>
                  {isGit && <TabsTrigger value="git">{t('ui.stacks.gitSync')}</TabsTrigger>}
                </TabsList>
                {editing && (
                  <div className="ml-auto flex items-center gap-3 pb-1">
                    {dirty[tab] && (
                      <span className="hidden text-xs text-amber-700 @3xl:inline dark:text-amber-400">
                        {t('ui.stacks.dirty')}
                      </span>
                    )}
                    <ButtonGroup aria-label={file}>
                      <Button
                        size="sm"
                        variant={dirty[tab] ? 'default' : 'outline'}
                        disabled={disabled}
                        onClick={() => save(false)}
                      >
                        <Save />
                        {t('ui.common.save')}
                      </Button>
                      <Button size="sm" variant="outline" disabled={disabled} onClick={() => save(true)}>
                        {t('ui.stacks.redeploy')}
                      </Button>
                    </ButtonGroup>
                  </div>
                )}
              </div>
            )
          }
        />
        {[cli, detail].map(
          (query, i) =>
            query.error && (
              <p key={i} role="alert" className="px-4 py-2 text-sm text-destructive">
                {getErrorMessage(query.error)}{' '}
                <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                  {t('ui.common.retry')}
                </Button>
              </p>
            )
        )}
        {editing && missing.length > 0 && vars && (
          <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
            <div>
              <p className="font-medium">{t('ui.stacks.missingRuntimeVars', { count: missing.length })}</p>
              <p className="text-xs text-muted-foreground">{t('ui.stacks.runtimeHint')}</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={update.isPending}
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
                <Services detail={detail.data} />
              </TabsContent>
              <TabsContent value="compose" className="flex min-h-0 flex-col overflow-hidden p-4">
                <ComposeEditor
                  value={yaml}
                  error={update.variables?.compose_yaml === yaml ? update.error : null}
                  onChange={setCompose}
                  readOnly={update.isPending}
                />
              </TabsContent>
              <TabsContent value="env" className="min-h-0 overflow-hidden p-4">
                <fieldset className="h-full min-w-0" disabled={update.isPending}>
                  <EnvEditor draft={draft} onChange={setEnv} fill />
                </fieldset>
              </TabsContent>
              <TabsContent value="logs" className="min-h-0 overflow-auto p-4">
                <StackLogs detail={detail.data} />
              </TabsContent>
              {isGit && (
                <TabsContent value="git" keepMounted className="min-h-0 overflow-auto p-5">
                  <GitSyncBar key={stackId} envId={envId} stackId={stackId} />
                </TabsContent>
              )}
            </>
          )}
        </PageContent>
      </Tabs>
      <StackOpLogDrawer {...operation} />
    </PageShell>
  )
}
