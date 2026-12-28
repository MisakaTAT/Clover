import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { DialogAction } from '@/shared/components/dialog-action'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { Check, Info, RefreshCw, ScanSearch } from 'lucide-react'
import { StackIcon } from '@/shared/lib/resource-icons'
import { EmptyState, LoadingState, SearchInput, StatusLabel } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Spinner } from '@/shared/ui/spinner'
import { environmentPath } from '@/shared/lib/app-router'
import { cn } from '@/shared/lib/utils'
import { useAdoptStack, useDiscoverExternalStacks } from '@/features/stacks/api/use-stacks'
import { StackPaths } from '@/features/stacks/ui/stack-editors'
import type { DiscoveredExternalStack } from '@/types/app-bindings'

type Paths = { directory: string; file: string }

export function AdoptStackDialog({
  envId,
  onClose,
  initialProjectName,
}: {
  envId: string
  onClose: () => void
  initialProjectName?: string
}) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const projects = useDiscoverExternalStacks(envId)
  const adopt = useAdoptStack(envId)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(initialProjectName)
  const [drafts, setDrafts] = useState(() => new Map<string, Partial<Paths>>())
  const candidates = projects.data ?? []
  const multiple = candidates.length > 1
  const query = multiple ? search.trim().toLowerCase() : ''
  const visible = query
    ? candidates.filter((p) =>
        [p.project_name, p.working_dir, p.compose_file, ...p.services].some((value) =>
          value?.toLowerCase().includes(query)
        )
      )
    : candidates
  const selectedIndex = visible.findIndex((p) => p.project_name === selected)
  // Only fall back during search or discovery, never when a requested project is missing.
  const activeIndex = selected && !query ? selectedIndex : Math.max(0, selectedIndex)
  const project = visible[activeIndex]
  const activeRow = useRef<HTMLButtonElement>(null)
  const draft = project && drafts.get(project.project_name)
  const directory = draft?.directory ?? project?.working_dir ?? ''
  const file = draft?.file ?? project?.compose_file ?? ''
  const busy = adopt.isPending

  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, project?.project_name])

  function changeSearch(value: string) {
    if (project) setSelected(project.project_name)
    setSearch(value)
  }

  function update(patch: Partial<Paths>) {
    if (!project) return
    setDrafts((prev) => new Map(prev).set(project.project_name, { ...prev.get(project.project_name), ...patch }))
  }

  function submit() {
    if (!project || !directory.trim() || busy) return
    adopt.mutate(
      { project_name: project.project_name, working_dir: directory.trim(), compose_file: file.trim() || null },
      { onSuccess: ({ summary }) => navigate(environmentPath(envId, 'stacks', summary.id)) }
    )
  }

  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      title={t(initialProjectName ? 'ui.stacks.adopt' : 'ui.stacks.discover')}
      icon={ScanSearch}
      widthClassName={multiple ? 'w-[min(960px,95vw)] min-w-0' : 'w-[min(680px,95vw)] min-w-0'}
      heightClassName="h-[min(80vh,600px)]"
      disableClose={busy}
      headerActions={
        <DialogAction
          label={t('ui.common.refresh')}
          disabled={busy || projects.isFetching}
          onClick={() => void projects.refetch()}
        >
          <RefreshCw className={projects.isFetching ? 'animate-spin' : undefined} />
        </DialogAction>
      }
      footer={
        candidates.length > 0 &&
        !projects.error && (
          <div className="flex items-center justify-between gap-4">
            <p className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" />
              {t('ui.stacks.adoptHint')}
            </p>
            <Button disabled={!project || !directory.trim() || busy} onClick={submit} className="min-w-20">
              {busy && <Spinner />}
              {t('ui.stacks.adopt')}
            </Button>
          </div>
        )
      }
    >
      {projects.isPending ? (
        <LoadingState />
      ) : projects.error ? (
        <QueryErrorAlert
          className="min-h-40"
          busy={projects.isFetching}
          error={projects.error}
          onRetry={projects.refetch}
        />
      ) : !candidates.length ? (
        <EmptyState compact illustration="stacks" title={t('ui.stacks.noExternal')} />
      ) : (
        <fieldset disabled={busy} className={cn('min-w-0 text-sm', multiple && 'grid gap-5 sm:grid-cols-[34%_1fr]')}>
          {multiple && (
            <div className="flex min-w-0 flex-col gap-2 border-b pb-3 sm:border-r sm:border-b-0 sm:pr-5 sm:pb-0">
              <SearchInput
                inputClassName="text-sm"
                value={search}
                onChange={changeSearch}
                placeholder={t('ui.stacks.searchExternal')}
              />
              <div className="-mr-3 h-32 space-y-1 overflow-y-auto overscroll-contain pr-3 sm:h-[clamp(16rem,80vh-11rem,24rem)]">
                {visible.map(({ project_name, working_dir }, index) => {
                  const active = index === activeIndex
                  return (
                    <button
                      key={project_name}
                      ref={active ? activeRow : undefined}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelected(project_name)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-primary/10 aria-pressed:text-primary"
                    >
                      <span className="grid min-w-0 flex-1 gap-1">
                        <span className="truncate font-medium" title={project_name}>
                          {project_name}
                        </span>
                        <span
                          className={
                            working_dir
                              ? 'truncate font-mono text-xs text-muted-foreground'
                              : 'truncate text-xs text-muted-foreground'
                          }
                          title={working_dir ?? undefined}
                        >
                          {working_dir || t('ui.stacks.missingDirectory')}
                        </span>
                      </span>
                      {active && <Check className="size-4 shrink-0" />}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {project ? (
            <div className="min-w-0 space-y-5" key={project.project_name}>
              <ProjectHeading project={project} />
              <StackPaths
                adopting
                directory={directory}
                file={file}
                setDirectory={(directory) => update({ directory })}
                setFile={(file) => update({ file })}
              />
              {project.services.length > 0 && (
                <div className="space-y-2">
                  <h4 className="flex items-baseline gap-2 text-sm font-semibold">
                    {t('ui.stacks.servicesCount')}
                    <span className="text-xs text-muted-foreground tabular-nums">{project.services.length}</span>
                  </h4>
                  <ul className="-mr-3 flex max-h-21 flex-wrap gap-1.5 overflow-y-auto overscroll-contain pr-3 sm:max-h-[clamp(5.25rem,80vh-27rem,10.875rem)]">
                    {project.services.map((service) => (
                      <li
                        key={service}
                        className="rounded-md bg-muted px-2 py-1 font-mono text-xs wrap-anywhere dark:bg-white/10"
                      >
                        {service}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="self-center">
              <EmptyState compact illustration="search" title={t('ui.common.noMatch')} />
            </div>
          )}
        </fieldset>
      )}
    </StandardDialog>
  )
}

function ProjectHeading({ project }: { project: DiscoveredExternalStack }) {
  const { t } = useTranslation()
  const { running_containers: running, total_containers: total } = project
  return (
    <div className="flex min-h-8 items-center gap-2">
      <StackIcon className="size-4 shrink-0 text-muted-foreground" />
      <h3 className="min-w-0 flex-1 truncate text-base font-semibold" title={project.project_name}>
        {project.project_name}
      </h3>
      <StatusLabel tone={!running ? 'muted' : running === total ? 'success' : 'warning'}>
        {total ? t('ui.containers.runningStats', { running, total }) : t('ui.stacks.configOnly')}
      </StatusLabel>
    </div>
  )
}
