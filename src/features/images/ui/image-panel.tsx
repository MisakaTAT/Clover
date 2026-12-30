import { useOpenContainerEditor } from '@/features/containers/ui/run-container/use-open-container-editor'
import { ColumnSettings } from '@/shared/components/data-table'
import { useImageTable } from '@/features/images/ui/use-image-table'
import { ImageTable } from '@/features/images/ui/image-table'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { usePageIntent } from '@/shared/hooks/use-page-intent'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { qk } from '@/shared/api/query-keys'
import { useQueryClient } from '@tanstack/react-query'
import type { Image, ImageOperation, VulnerabilityScanSummary } from '@/types/app-bindings'
import { toast } from '@/shared/components/toast'
import { imageRefLabel, listSelectableImageRefs } from '@/shared/lib/docker-image-ref'
import { ImageTagDialog } from '@/features/images/ui/image-tag-dialog'
import { useImageUpdates, hasUpdate } from '@/features/images/api/use-image-updates'
import { imageUpdateKey, localImageIds } from '@/features/images/lib/image-updates'
import { isActive } from '@/features/tasks/model/tasks'
import { startImageTask, useImageTasks } from '@/features/images/model/image-tasks'
import { exportRequest } from '@/features/images/model/image-archive-schema'
import { ImageBuildDialog } from '@/features/images/ui/image-build-dialog'
import { ImageTaskDialog } from '@/features/images/ui/image-task-dialog'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Hammer, Eraser, ListChecks, ArrowDownToLine, FolderUp, Trash2, Wrench } from 'lucide-react'
import { usePendingReports } from '@/features/security/model/use-pending-reports'
import { useReportActions, useLatestSecurityScans } from '@/features/security/ui/use-reports'
import ImagePullDialog from '@/features/images/ui/image-pull-dialog'
import ImageArchiveDialog from '@/features/images/ui/image-archive-dialog'
import ImageLayersDialog from '@/features/images/ui/image-layers-dialog'
import ResourceInspectDialog from '@/features/resources/ui/resource-inspect-dialog'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Checkbox } from '@/shared/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import {
  ConfirmDialog,
  PageShell,
  PageToolbar,
  ToolbarButton,
  PageContent,
  ToolbarSearch,
  RefreshButton,
} from '@/shared/components'
import {
  useImageMutations,
  useImages,
  imagePruneOptions,
  type ImagePruneOption,
  usePruneImages,
  useRemoveImage,
} from '@/features/images/api/use-images'
import { ImageActionsMenu } from '@/features/images/ui/image-actions-menu'

type TaskForm =
  | Exclude<ImageOperation, { kind: 'pull' | 'build' | 'check' }>
  | { kind: 'pull' }
  | { kind: 'build'; initial?: Extract<ImageOperation, { kind: 'build' }> }

interface ImagePanelProps {
  envId: string
}

export default function ImagePanel({ envId }: ImagePanelProps) {
  const controls = useImageTable(envId)
  const { t } = useTranslation()
  const { data: images = [], isPending, isFetching, error } = useImages(envId)
  const latestQuery = useLatestSecurityScans(envId)
  const { view, choose, runScan, dialogs } = useReportActions(envId)
  const latest = useMemo(() => {
    const map = new Map<string, VulnerabilityScanSummary>()
    for (const scan of latestQuery.data?.items ?? []) {
      if (scan.image_digest) map.set(scan.image_digest, scan)
    }
    return map
  }, [latestQuery.data?.items])
  const qc = useQueryClient()
  const localIds = useMemo(() => localImageIds(images), [images])
  const updates = useImageUpdates(envId, localIds)
  const [tagTarget, setTagTarget] = useState<Image | null>(null)
  const position = useListPosition(!isPending)
  const openEditor = useOpenContainerEditor(envId, position.capture)
  const refs = useMemo(() => listSelectableImageRefs(images), [images])
  const removeImage = useRemoveImage(envId)
  const pruneImages = usePruneImages(envId)

  const [search, setSearch] = usePageSearch()
  const tasks = useImageTasks(envId)
  const active = useMemo(() => new Map(tasks.filter(isActive).map((task) => [task.key, task])), [tasks])
  const { removing, pruning } = useImageMutations(envId)
  const checking = tasks.some((task) => task.request.kind === 'check' && isActive(task))
  const pendingReports = usePendingReports(envId)
  const locked = new Set([...removing, ...pendingReports].map(imageUpdateKey))
  function isBusy(image: string) {
    const key = imageUpdateKey(image)
    return pruning || active.has(key) || locked.has(key)
  }
  const [form, setForm] = useState<TaskForm | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const selectedTask = tasks.find((task) => task.id === selected)
  usePageIntent('task', setSelected)
  useCreateIntent(() => setForm({ kind: 'pull' }))
  function closeForm() {
    setForm(null)
  }
  function start(request: ImageOperation) {
    if (request.kind === 'check') {
      setSelected(startImageTask(qc, envId, request))
      return
    }
    const duplicatePull = request.kind === 'pull' && active.get(imageUpdateKey(request.image))?.request.kind === 'pull'
    if (pruning || (request.kind !== 'import' && !duplicatePull && isBusy(request.image))) {
      toast.warning(t('ui.images.busy'))
      return
    }
    const id = startImageTask(qc, envId, request)
    closeForm()
    if (request.kind !== 'import' && request.kind !== 'export') setSelected(id)
  }
  function retry(request: ImageOperation) {
    if (request.kind === 'check' || request.kind === 'pull') return start(request)
    setSelected(null)
    setForm(request.kind === 'build' ? { kind: 'build', initial: request } : request)
  }
  const [removeTarget, setRemoveTarget] = useState<Image | null>(null)
  const [inspectTarget, setInspectTarget] = useState<Image | null>(null)
  const [layersTarget, setLayersTarget] = useState<Image | null>(null)
  const [removeForce, setRemoveForce] = useState(false)
  const [cleanupTarget, setCleanupTarget] = useState<ImagePruneOption | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return images
    return images.filter(
      (img) => (img.repository + ':' + img.tag).toLowerCase().includes(q) || img.id.toLowerCase().includes(q)
    )
  }, [images, search])

  const cleanupTitle = t(cleanupTarget?.title ?? 'ui.images.cleanupFallback')

  const filtering = Boolean(search.trim())
  const showEmptyAction = !filtering && !images.length && !isPending && !error
  const importButton = (
    <ToolbarButton
      icon={FolderUp}
      label={t('ui.images.importTitle')}
      variant={showEmptyAction ? 'ghost' : 'outline'}
      size={showEmptyAction ? 'sm' : 'default'}
      disabled={pruning}
      onClick={() => setForm({ kind: 'import', path: '' })}
    />
  )
  const createButton = (
    <Button
      disabled={pruning}
      variant={showEmptyAction ? 'default' : 'outline'}
      onClick={() => setForm({ kind: 'pull' })}
    >
      <ArrowDownToLine />
      {t('ui.images.pull')}
    </Button>
  )

  return (
    <PageShell>
      <PageToolbar
        right={
          <ButtonGroup aria-label={t('ui.workspace.tabImages')}>
            {!showEmptyAction && createButton}
            <ToolbarButton
              icon={Hammer}
              label={t('ui.images.build')}
              disabled={pruning}
              onClick={() => setForm({ kind: 'build' })}
            />
            {!showEmptyAction && importButton}
            <ToolbarButton
              icon={ListChecks}
              label={t('ui.images.check')}
              busy={checking}
              disabled={refs.length === 0 || checking}
              onClick={() => startImageTask(qc, envId, { kind: 'check', images: refs })}
            />
          </ButtonGroup>
        }
        tools={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={pruning || active.size > 0 || locked.size > 0}
                data-slot="button"
                render={
                  <Button
                    variant="outline"
                    type="button"
                    size="icon"
                    title={t('ui.dashboard.clean')}
                    aria-label={t('ui.dashboard.clean')}
                  />
                }
              >
                <Eraser />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-40">
                {imagePruneOptions.map((option) => {
                  const Icon = option.method === 'pruneBuilderCache' ? Wrench : Trash2
                  return (
                    <DropdownMenuItem key={option.method} onClick={() => setCleanupTarget(option)}>
                      <Icon className="size-3.5" />
                      {t(option.title)}
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
            <ColumnSettings {...controls} />
            <RefreshButton
              busy={isFetching}
              onClick={() => void qc.invalidateQueries({ queryKey: qk.images(envId) })}
            />
          </>
        }
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.images')} value={search} onChange={setSearch} />
      </PageToolbar>
      <PageContent ref={position.ref} bleed>
        <ImageTable
          controls={controls}
          data={filtered}
          loading={isPending}
          error={error}
          latest={latest}
          view={view}
          updates={updates}
          active={active}
          openTask={setSelected}
          renderActions={(img) => {
            const ref = imageRefLabel(img)
            return (
              <ImageActionsMenu
                image={img}
                onScan={() => runScan({ imageRef: ref })}
                onReport={() => choose(ref)}
                onRun={() => openEditor({ mode: 'create' }, ref)}
                onTag={() => setTagTarget(img)}
                onPush={() => setForm({ kind: 'push', image: ref })}
                onPull={hasUpdate(updates, ref) ? () => start({ kind: 'pull', image: ref, platform: null }) : undefined}
                busy={isBusy(ref)}
                onExport={() => setForm(exportRequest(img))}
                onLayers={() => setLayersTarget(img)}
                onInspect={() => setInspectTarget(img)}
                onRemove={() => {
                  setRemoveForce(false)
                  setRemoveTarget(img)
                }}
              />
            )
          }}
          empty={
            filtering
              ? {
                  illustration: 'search',
                  title: t('ui.images.noMatch', { query: search }),
                  onClearFilters: () => setSearch(''),
                }
              : {
                  illustration: 'images',
                  title: t('ui.images.empty'),
                  description: t('ui.images.emptyBody'),
                  action: createButton,
                  secondaryActions: importButton,
                }
          }
        />
      </PageContent>

      {dialogs}
      <DialogPresence>
        {tagTarget && (
          <ImageTagDialog envId={envId} image={tagTarget} isBusy={isBusy} close={() => setTagTarget(null)} />
        )}
      </DialogPresence>
      <ConfirmDialog
        open={form?.kind === 'push'}
        onOpenChange={closeForm}
        title={t('ui.images.push')}
        description={t('ui.images.pushConfirm', { image: form?.kind === 'push' ? form.image : '' })}
        confirmText={t('ui.images.push')}
        onConfirm={() => {
          if (form?.kind === 'push') start(form)
        }}
      />
      <DialogPresence>
        {form?.kind === 'pull' && <ImagePullDialog start={start} onOpenChange={closeForm} />}
      </DialogPresence>
      <DialogPresence>
        {(form?.kind === 'import' || form?.kind === 'export') && (
          <ImageArchiveDialog key={form.kind} initial={form} start={start} onOpenChange={closeForm} />
        )}
      </DialogPresence>
      <DialogPresence>
        {form?.kind === 'build' && <ImageBuildDialog initial={form.initial} start={start} close={closeForm} />}
      </DialogPresence>
      <DialogPresence>
        {selectedTask && (
          <ImageTaskDialog task={selectedTask} checking={checking} close={() => setSelected(null)} retry={retry} />
        )}
      </DialogPresence>

      <DialogPresence>
        {inspectTarget ? (
          <ResourceInspectDialog
            envId={envId}
            kind="image"
            targetId={inspectTarget.id}
            targetLabel={imageRefLabel(inspectTarget)}
            onClose={() => setInspectTarget(null)}
          />
        ) : null}
      </DialogPresence>

      <DialogPresence>
        {layersTarget && (
          <ImageLayersDialog
            envId={envId}
            image={layersTarget}
            onOpenChange={(open) => {
              if (!open) {
                setLayersTarget(null)
              }
            }}
          />
        )}
      </DialogPresence>

      <DialogPresence>
        {removeTarget && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setRemoveTarget(null)
            }}
            title={t('ui.images.deleteTitle')}
            description={t('ui.images.deleteDesc', { name: imageRefLabel(removeTarget) })}
            destructive
            confirmText={t('ui.common.delete')}
            extra={
              <label className="flex w-full cursor-pointer items-start gap-2.5 text-left">
                <Checkbox checked={removeForce} onCheckedChange={setRemoveForce} className="mt-0.5" />
                <span className="text-xs leading-snug text-muted-foreground">{t('ui.images.forceDelete')}</span>
              </label>
            }
            onConfirm={() => {
              removeImage.mutate({ imageId: imageRefLabel(removeTarget), force: removeForce })
            }}
          />
        )}
      </DialogPresence>

      <ConfirmDialog
        open={cleanupTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCleanupTarget(null)
        }}
        title={cleanupTitle}
        description={cleanupTarget && t(cleanupTarget.description)}
        destructive
        confirmText={cleanupTitle}
        onConfirm={() => {
          if (cleanupTarget) pruneImages.mutate(cleanupTarget)
        }}
      />
    </PageShell>
  )
}
