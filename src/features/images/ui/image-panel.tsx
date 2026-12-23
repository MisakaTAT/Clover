import { useOpenContainerEditor } from '@/features/containers/ui/run-container/use-open-container-editor'
import { ColumnSettings } from '@/shared/components/data-table'
import { useImageTable } from '@/features/images/ui/use-image-table'
import { ImageTable } from '@/features/images/ui/image-table'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useListPosition } from '@/shared/hooks/use-list-position'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { usePageIntent } from '@/shared/hooks/use-page-intent'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useQueryClient } from '@tanstack/react-query'
import { commands, type Image, type ImageOperation, type VulnerabilityScanSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { toast } from '@/shared/components/toast'
import { imageRefLabel, listSelectableImageRefs } from '@/shared/lib/docker-image-ref'
import { ImageTagDialog } from '@/features/images/ui/image-tag-dialog'
import { useImageUpdates, hasUpdate } from '@/features/images/api/use-image-updates'
import { imageUpdateKey } from '@/features/images/lib/image-updates'
import { clearFinished, isActive, startImageTask, useImageTasks } from '@/features/images/model/image-tasks'
import { exportRequest } from '@/features/images/model/image-export-schema'
import { ImageBuildDialog } from '@/features/images/ui/image-build-dialog'
import { ImageTaskDialog } from '@/features/images/ui/image-task-dialog'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Hammer, ListTodo, Eraser, ListChecks, Download, FolderUp, Trash2, Wrench } from 'lucide-react'
import { usePendingReports } from '@/features/security/model/use-pending-reports'
import { useReports } from '@/features/security/ui/use-reports'
import ImagePullDialog from '@/features/images/ui/image-pull-dialog'
import ImageExportDialog from '@/features/images/ui/image-export-dialog'
import ImageImportDialog from '@/features/images/ui/image-import-dialog'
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
  usePruneBuilderCache,
  usePruneDanglingImages,
  usePruneUnusedImages,
  useRemoveImage,
} from '@/features/images/api/use-images'
import { ImageActionsMenu } from '@/features/images/ui/image-actions-menu'

type TaskForm =
  | Exclude<ImageOperation, { kind: 'pull' | 'build' }>
  | { kind: 'pull' }
  | { kind: 'build'; initial?: Extract<ImageOperation, { kind: 'build' }> }

interface ImagePanelProps {
  envId: string
}

export default function ImagePanel({ envId }: ImagePanelProps) {
  const controls = useImageTable(envId)
  const { t } = useTranslation()
  const { data: images = [], isPending, isFetching, error, refetch } = useImages(envId)
  const { latest: latestQuery, view, choose, runScan, dialogs } = useReports(envId)
  const latest = useMemo(() => {
    const map = new Map<string, VulnerabilityScanSummary>()
    for (const scan of latestQuery.data?.items ?? []) {
      if (scan.image_digest) map.set(scan.image_digest, scan)
    }
    return map
  }, [latestQuery.data?.items])
  const qc = useQueryClient()
  const updates = useImageUpdates(envId)
  const [tagTarget, setTagTarget] = useState<Image | null>(null)
  const position = useListPosition(!isPending)
  const openEditor = useOpenContainerEditor(envId, position.capture)
  const refs = useMemo(() => listSelectableImageRefs(images), [images])
  const check = useInvalidatingMutation({
    mutationKey: [...qk.images(envId), 'check'],
    mutationFn: () => commands.checkImageUpdates(envId, refs),
    invalidate: [qk.imageUpdates(envId)],
  })
  const removeImage = useRemoveImage(envId)
  const pruneDanglingImages = usePruneDanglingImages(envId)
  const pruneUnusedImages = usePruneUnusedImages(envId)
  const pruneBuilderCache = usePruneBuilderCache(envId)

  const [search, setSearch] = usePageSearch()
  const tasks = useImageTasks(envId)
  const active = useMemo(() => new Map(tasks.filter(isActive).map((task) => [task.key, task])), [tasks])
  const { removing, pruning, checking } = useImageMutations(envId)
  const pendingReports = usePendingReports(envId)
  const locked = new Set([...removing, ...pendingReports].map(imageUpdateKey))
  function isBusy(image: string) {
    const key = imageUpdateKey(image)
    return pruning || active.has(key) || locked.has(key)
  }
  const [form, setForm] = useState<TaskForm | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  usePageIntent('task', (id) => {
    if (tasks.some((task) => task.id === id)) setSelected(id)
  })
  useCreateIntent(() => setForm({ kind: 'pull' }))
  function closeForm() {
    setForm(null)
  }
  function start(request: ImageOperation) {
    const duplicatePull = request.kind === 'pull' && active.get(imageUpdateKey(request.image))?.request.kind === 'pull'
    if (pruning || (request.kind !== 'import' && !duplicatePull && isBusy(request.image))) {
      toast.warning(t('ui.images.busy'))
      return
    }
    const id = startImageTask(qc, envId, request)
    closeForm()
    setSelected(id)
  }
  function retry(request: ImageOperation) {
    if (request.kind === 'pull') return start(request)
    setSelected(null)
    setForm(request.kind === 'build' ? { kind: 'build', initial: request } : request)
  }
  const [removeTarget, setRemoveTarget] = useState<Image | null>(null)
  const [inspectTarget, setInspectTarget] = useState<Image | null>(null)
  const [layersTarget, setLayersTarget] = useState<Image | null>(null)
  const [removeForce, setRemoveForce] = useState(false)
  const [cleanupTarget, setCleanupTarget] = useState<'dangling' | 'unused' | 'builder' | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return images
    return images.filter(
      (img) => (img.repository + ':' + img.tag).toLowerCase().includes(q) || img.id.toLowerCase().includes(q)
    )
  }, [images, search])

  const cleanupDialog = cleanupTarget
    ? {
        dangling: {
          title: t('ui.images.pruneDanglingTitle'),
          description: t('ui.images.pruneDanglingDesc'),
          confirmText: t('ui.images.pruneDanglingTitle'),
        },
        unused: {
          title: t('ui.images.pruneUnusedTitle'),
          description: t('ui.images.pruneUnusedDesc'),
          confirmText: t('ui.images.pruneUnusedTitle'),
        },
        builder: {
          title: t('ui.images.pruneCacheTitle'),
          description: t('ui.images.pruneCacheDesc'),
          confirmText: t('ui.images.pruneCacheTitle'),
        },
      }[cleanupTarget]
    : null

  const removeDescription = removeTarget ? t('ui.images.deleteDesc', { name: imageRefLabel(removeTarget) }) : ''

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
      <Download />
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
              onClick={() => check.mutate()}
            />
          </ButtonGroup>
        }
        tools={
          <>
            {tasks.length > 0 && (
              <ToolbarButton
                icon={ListTodo}
                iconOnly
                label={t('ui.images.tasks')}
                onClick={() => setSelected('')}
                className={active.size ? 'w-auto gap-1 px-2' : undefined}
              >
                {active.size > 0 && (
                  <span className="text-xs font-medium text-primary tabular-nums">{active.size}</span>
                )}
              </ToolbarButton>
            )}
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
                <DropdownMenuItem onClick={() => setCleanupTarget('dangling')}>
                  <Trash2 className="size-3.5" />
                  {t('ui.images.pruneDanglingTitle')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setCleanupTarget('unused')}>
                  <Trash2 className="size-3.5" />
                  {t('ui.images.pruneUnusedTitle')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setCleanupTarget('builder')}>
                  <Wrench className="size-3.5" />
                  {t('ui.images.pruneCacheTitle')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <ColumnSettings {...controls} />
            <RefreshButton busy={isFetching} onClick={() => void refetch()} />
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
                onScan={() => runScan(ref)}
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
              ? { illustration: 'search', title: t('ui.images.noMatch', { query: search }) }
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
        {form?.kind === 'import' && <ImageImportDialog path={form.path} start={start} onOpenChange={closeForm} />}
      </DialogPresence>
      <DialogPresence>
        {form?.kind === 'export' && <ImageExportDialog initial={form} start={start} onOpenChange={closeForm} />}
      </DialogPresence>
      <DialogPresence>
        {form?.kind === 'build' && <ImageBuildDialog initial={form.initial} start={start} close={closeForm} />}
      </DialogPresence>
      <DialogPresence>
        {selected !== null && tasks.length > 0 && (
          <ImageTaskDialog
            tasks={tasks}
            selected={selected}
            select={setSelected}
            close={() => setSelected(null)}
            retry={retry}
            clear={() => {
              clearFinished(envId)
              if (!active.size) setSelected(null)
            }}
          />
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
            open
            image={layersTarget}
            onOpenChange={(open) => {
              if (!open) {
                setLayersTarget(null)
              }
            }}
          />
        )}
      </DialogPresence>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null)
        }}
        title={t('ui.images.deleteTitle')}
        description={removeDescription}
        destructive
        confirmText={t('ui.common.delete')}
        extra={
          <label className="flex w-full cursor-pointer items-start gap-2.5 text-left">
            <Checkbox checked={removeForce} onCheckedChange={(c) => setRemoveForce(c === true)} className="mt-0.5" />
            <span className="text-xs leading-snug text-muted-foreground">{t('ui.images.forceDelete')}</span>
          </label>
        }
        onConfirm={() => {
          if (!removeTarget) return
          const target = removeTarget
          const force = removeForce
          removeImage.mutate({ imageId: imageRefLabel(target), force })
        }}
      />

      <ConfirmDialog
        open={cleanupTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCleanupTarget(null)
        }}
        title={cleanupDialog?.title ?? t('ui.images.cleanupFallback')}
        description={cleanupDialog?.description}
        destructive
        confirmText={cleanupDialog?.confirmText ?? t('ui.images.cleanupFallback')}
        onConfirm={() => {
          if (cleanupTarget === 'dangling') {
            pruneDanglingImages.mutate()
            return
          }
          if (cleanupTarget === 'unused') {
            pruneUnusedImages.mutate()
            return
          }
          if (cleanupTarget === 'builder') {
            pruneBuilderCache.mutate()
          }
        }}
      />
    </PageShell>
  )
}
