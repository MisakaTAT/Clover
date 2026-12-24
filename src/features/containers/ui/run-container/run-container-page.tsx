import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { useQuery } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { ListChecks, Play, Replace, RotateCcw, Terminal, TriangleAlert } from 'lucide-react'
import { commands, type RunContainer } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { PageShell, PageContent } from '@/shared/components/page-shell'
import { EntityHero } from '@/shared/components/entity-hero'
import { UnsavedChanges } from '@/shared/components/app-router'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { environmentPath, parseEnvironmentPath, type ContainerEditor } from '@/shared/lib/app-router'
import { getErrorMessage } from '@/shared/lib/errors'
import { toastFormErrors } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/tabs'
import { runFormFromSpec } from '@/features/containers/lib/container-workbench'
import { buildRunParamsFromForm } from '@/features/containers/lib/docker-run-cli'
import {
  runContainerFormDefaultValues,
  runContainerFormSchema,
  type RunContainerFormValues,
} from '@/features/containers/model/run-container-schema'
import { BasicFields } from '@/features/containers/ui/run-container/basic-fields'
import { EnvFields, CommandFields } from '@/features/containers/ui/run-container/command-and-env-fields'
import { DockerCommandEditor } from '@/features/containers/ui/run-container/docker-command-editor'
import {
  NetworkStorageFields,
  HealthFields,
  ResourceFields,
} from '@/features/containers/ui/run-container/advanced-fields'
import { RuntimeFields } from '@/features/containers/ui/run-container/runtime-fields'
import { useRunContainerFlow } from '@/features/containers/ui/run-container/use-run-container'
import { PullProgress } from '@/features/containers/ui/run-container/pull-progress'

type Props = { envId: string; editor: ContainerEditor }
const sections = {
  basic: [
    'image',
    'name',
    'pullPolicy',
    'platform',
    'network',
    'ipv4Address',
    'ipv6Address',
    'ports',
    'publishAllPorts',
    'volumes',
    'restartPolicy',
    'restartMaxRetry',
    'autoRemove',
  ],
  env: [
    'envEntries',
    'labelEntries',
    'commandMode',
    'commandText',
    'commandArgs',
    'entrypointMode',
    'entrypointText',
    'entrypointArgs',
    'user',
    'workingDir',
    'hostname',
    'tty',
    'openStdin',
    'init',
    'stopSignal',
    'stopTimeout',
    'attach',
  ],
  networkStorage: [
    'networkAliases',
    'domainname',
    'macAddress',
    'dns',
    'dnsOptions',
    'dnsSearch',
    'links',
    'extraHosts',
    'exposedPorts',
    'volumeDriver',
    'volumesFrom',
    'tmpfs',
    'storageOpt',
  ],
  resources: [
    'cpuShares',
    'cpuQuotaCores',
    'cpuPeriodUs',
    'cpuQuotaUs',
    'cpuRealtimePeriodUs',
    'cpuRealtimeRuntimeUs',
    'cpusetCpus',
    'cpusetMems',
    'memoryMb',
    'memoryReservationMb',
    'memorySwapMb',
    'memorySwappiness',
    'shmSizeMb',
    'pidsLimit',
    'blkioWeight',
    'oomKillDisable',
    'oomScoreAdj',
    'ulimits',
    'gpus',
    'devices',
    'deviceCgroupRules',
  ],
  runtime: [
    'privileged',
    'readOnly',
    'capAdd',
    'capDrop',
    'securityOpt',
    'sysctls',
    'groupAdd',
    'cgroupParent',
    'runtime',
    'isolation',
    'pidMode',
    'ipcMode',
    'usernsMode',
    'cgroupnsMode',
    'utsMode',
  ],
  health: [
    'healthCmd',
    'healthInterval',
    'healthTimeout',
    'healthRetries',
    'healthStartPeriod',
    'healthStartInterval',
    'noHealthcheck',
    'logDriver',
    'logOptions',
  ],
} satisfies Record<string, (keyof RunContainerFormValues)[]>

type Tab = keyof typeof sections
const tabs = Object.keys(sections) as Tab[]
const fieldTabs = new Map<string, Tab>(tabs.flatMap((tab) => sections[tab].map((name) => [name, tab] as const)))
function fieldTab(field: string) {
  return fieldTabs.get(field) ?? 'basic'
}

export default function RunContainerPage({ envId, editor }: Props) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const params = usePageParams()
  const [from] = useState(() => params.get('from') ?? '')
  const source = parseEnvironmentPath(from)
  const canReturn = source?.envId === envId && !source.editor
  const returnPath =
    canReturn && ['images', 'containers'].includes(source.section) ? from : environmentPath(envId, 'containers')
  const back = () => navigate(returnPath, { replace: true })
  const detailSearch =
    canReturn && source.section === 'images' ? new URLSearchParams({ from }).toString() : returnPath.split('?')[1]
  const title =
    editor.mode === 'recreate'
      ? t('ui.workbench.recreate')
      : editor.mode === 'duplicate'
        ? t('ui.workbench.duplicate')
        : t('ui.run.title')
  const id = editor.containerId
  const query = useQuery({
    queryKey: qk.recreateSpec(envId, id ?? ''),
    queryFn: () => commands.getContainerRecreateSpec(envId, id!),
    enabled: !!id,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  if (id && !query.data)
    return (
      <PageShell>
        <EntityHero title={title} onBack={back} />
        <PageContent loading={query.isPending}>
          {query.error && (
            <div className="flex items-center justify-between gap-3 rounded-xl border p-4 text-sm" role="alert">
              {getErrorMessage(query.error)}
              <Button variant="outline" onClick={() => void query.refetch()}>
                {t('ui.common.retry')}
              </Button>
            </div>
          )}
        </PageContent>
      </PageShell>
    )
  return (
    <Editor
      envId={envId}
      editor={editor}
      back={back}
      detailSearch={detailSearch}
      title={title}
      initialImage={params.get('image') ?? ''}
      spec={query.data}
    />
  )
}

function Editor({
  envId,
  editor,
  back,
  detailSearch,
  title,
  initialImage,
  spec,
}: Props & { back: () => void; detailSearch?: string; title: string; initialImage: string; spec?: RunContainer }) {
  const { t, i18n } = useTranslation()
  const [, navigate] = useLocation()
  const recreate = editor.mode === 'recreate'
  const [tab, setTab] = useState<Tab>('basic')
  const [cli, setCli] = useState(false)
  const [command, setCommand] = useState('')
  const [defaults] = useState(() =>
    spec
      ? runFormFromSpec(spec, editor.mode === 'duplicate')
      : { ...runContainerFormDefaultValues, image: initialImage }
  )
  const form = useForm<RunContainerFormValues>({
    resolver: zodResolver(runContainerFormSchema),
    defaultValues: defaults,
    shouldFocusError: false,
  })
  const {
    formState: { isDirty, dirtyFields, errors },
  } = form
  const { progress, submit, edit } = useRunContainerFlow(envId, recreate ? editor.containerId : undefined)
  const busy = !!progress && !progress.error && !progress.id
  const success = progress?.id
  useEffect(() => {
    if (success)
      navigate(environmentPath(envId, 'containers', success) + (detailSearch ? '?' + detailSearch : ''), {
        replace: true,
      })
  }, [success, navigate, envId, detailSearch])

  const labels = {
    basic: t('ui.run.basic'),
    env: t('ui.run.processTab'),
    networkStorage: t('ui.run.networkStorage'),
    resources: t('ui.run.resourcesTab'),
    runtime: t('ui.run.runtimeSecurity'),
    health: t('ui.run.healthLogs'),
  }
  const invalid = new Set(Object.keys(errors).map(fieldTab))
  const run = (values: RunContainerFormValues) => {
    void submit({ params: { ...spec, ...buildRunParamsFromForm(values) }, policy: values.pullPolicy })
  }
  const onSubmit = form.handleSubmit(run, (issues) => {
    setTab(fieldTab(Object.keys(issues)[0]))
    toastFormErrors(issues, t('ui.run.submitFailed'))
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('#run-container-builder-form [aria-invalid=true]')?.focus()
    )
  })
  const changes = new Set(Object.keys(dirtyFields).map(fieldTab))
  return (
    <PageShell>
      {!success && (busy || isDirty || !!command.trim()) && <UnsavedChanges busy={busy} />}
      <EntityHero
        title={title}
        subtitle={spec?.name}
        onBack={progress ? undefined : back}
        actions={
          progress ? (
            progress.error ? (
              <>
                <Button variant="outline" onClick={edit}>
                  {t('ui.run.backToEdit')}
                </Button>
                <Button onClick={() => void submit(progress.request)}>
                  <RotateCcw />
                  {t('ui.common.retry')}
                </Button>
              </>
            ) : (
              progress.stage !== 'run' && (
                <Button variant="outline" onClick={edit}>
                  {progress.stage === 'pull' ? t('ui.run.abortPull') : t('ui.common.cancel')}
                </Button>
              )
            )
          ) : (
            <>
              {editor.mode === 'create' && (
                <Tabs value={cli ? 'cli' : 'form'} onValueChange={(value) => setCli(value === 'cli')}>
                  <TabsList>
                    <TabsTrigger value="form">
                      <ListChecks />
                      {t('ui.run.formMode')}
                    </TabsTrigger>
                    <TabsTrigger value="cli">
                      <Terminal />
                      {t('ui.run.cliMode')}
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              )}
              <Button type="submit" form="run-container-builder-form" disabled={cli && !command.trim()}>
                {recreate ? <Replace /> : <Play />}
                {recreate ? t('ui.run.rebuild') : t('ui.run.run')}
              </Button>
            </>
          )
        }
        tabs={
          !progress &&
          !cli && (
            <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
              <TabsList variant="line">
                {tabs.map((key) => (
                  <TabsTrigger key={key} value={key} className="px-2.5">
                    {labels[key]}
                    {invalid.has(key) && <span className="size-1.5 rounded-full bg-destructive" />}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )
        }
      />
      <PageContent
        key={progress ? 'progress' : cli ? 'cli' : tab}
        className="bg-card"
        scrollable={!cli || !!progress}
        innerClassName={cli && !progress ? 'motion-enter h-full' : 'motion-enter mx-auto w-full max-w-6xl py-1'}
      >
        {progress ? (
          <PullProgress progress={progress} recreate={recreate} />
        ) : cli ? (
          <DockerCommandEditor
            command={command}
            onChange={setCommand}
            dirty={isDirty}
            onRun={run}
            onImport={(values) => {
              form.reset(values, { keepDefaultValues: true })
              setTab('basic')
              setCli(false)
            }}
          />
        ) : (
          <form
            id="run-container-builder-form"
            className="@container [&_[data-slot=select-trigger]]:bg-background/60 [&_input]:bg-background/60 [&_textarea]:bg-background/60"
            onSubmit={onSubmit}
            noValidate
          >
            {spec && (
              <div className="mb-4 flex items-start gap-2 border-l-2 border-amber-500/60 bg-muted/30 px-3 py-2 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
                <div>
                  <p>{recreate ? t('ui.workbench.rollback') : t('ui.workbench.duplicateHint')}</p>
                  {recreate && changes.size > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('ui.run.changed', {
                        fields: tabs
                          .filter((key) => changes.has(key))
                          .map((key) => labels[key])
                          .join(i18n.language.startsWith('en') ? ', ' : '、'),
                      })}
                    </p>
                  )}
                </div>
              </div>
            )}
            {tab === 'basic' && <BasicFields form={form} envId={envId} recreate={recreate} />}
            {tab === 'env' && (
              <>
                <EnvFields form={form} />
                <CommandFields form={form} />
              </>
            )}
            {tab === 'networkStorage' && <NetworkStorageFields form={form} />}
            {tab === 'resources' && <ResourceFields form={form} />}
            {tab === 'runtime' && <RuntimeFields form={form} />}
            {tab === 'health' && <HealthFields form={form} />}
          </form>
        )}
      </PageContent>
    </PageShell>
  )
}
