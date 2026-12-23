import { ColumnSettings } from '@/shared/components/data-table'
import { useImageTable } from '@/features/images/ui/use-image-table'
import { ImageTable } from '@/features/images/ui/image-table'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useQueryClient } from '@tanstack/react-query'
import { commands, type Image, type VulnerabilityScanSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { toast } from '@/shared/components/toast'
import { imageRefLabel, listSelectableImageRefs } from '@/shared/lib/docker-image-ref'
import { ImageTagDialog } from '@/features/images/ui/image-tag-dialog'
import RunContainerDialog from '@/features/containers/ui/run-container/run-container-dialog'
import { useImageUpdates, hasUpdate } from '@/features/images/api/use-image-updates'
import { pullImage } from '@/features/images/lib/pull-image-stream'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eraser, ListChecks, Download, FolderUp, Trash2, Wrench } from 'lucide-react'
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
  useExportImage,
  useImages,
  usePruneBuilderCache,
  usePruneDanglingImages,
  usePruneUnusedImages,
  useRemoveImage,
} from '@/features/images/api/use-images'
import { ImageActionsMenu } from '@/features/images/ui/image-actions-menu'

interface ImagePanelProps {
  envId: string
}

export default function ImagePanel({ envId }: ImagePanelProps) {
  const controls = useImageTable(envId)
  const { t } = useTranslation()
  const { data: images = [], isPending, isFetching, error, refetch } = useImages(envId)
  const { latest: latestQuery, view, choose, runScan, dialogs, uploading, scanning } = useReports(envId)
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
  const [runTarget, setRunTarget] = useState<string | null>(null)
  const [pushTarget, setPushTarget] = useState<string | null>(null)
  const refs = useMemo(() => listSelectableImageRefs(images), [images])
  const check = useInvalidatingMutation({
    mutationFn: () => commands.checkImageUpdates(envId, refs),
    onSuccess: async (results) => {
      await qc.cancelQueries({ queryKey: qk.imageUpdates(envId) })
      qc.setQueryData(qk.imageUpdates(envId), results)
    },
  })
  const push = useInvalidatingMutation({
    mutationFn: (image: string) => commands.pushImage(envId, image),
    invalidate: [qk.images(envId)],
    onSuccess: (_, image) => {
      toast.success(t('ui.images.pushed', { image }))
    },
  })
  const { mutate: pull, isPending: pulling } = useInvalidatingMutation({
    mutationFn: (image: string) => pullImage(envId, image, { onProgress: () => {} }),
    invalidate: [qk.images(envId)],
    onSuccess: (_, image) => {
      toast.success(t('ui.images.pulled', { image }))
    },
  })
  const removeImage = useRemoveImage(envId)
  const exportImage = useExportImage(envId)
  const pruneDanglingImages = usePruneDanglingImages(envId)
  const pruneUnusedImages = usePruneUnusedImages(envId)
  const pruneBuilderCache = usePruneBuilderCache(envId)

  const [search, setSearch] = usePageSearch()
  const [showPull, setShowPull] = useState(false)
  useCreateIntent(() => setShowPull(true))
  const [showImport, setShowImport] = useState(false)
  const [exportTarget, setExportTarget] = useState<Image | null>(null)
  const [removeTarget, setRemoveTarget] = useState<Image | null>(null)
  const [inspectTarget, setInspectTarget] = useState<Image | null>(null)
  const [layersTarget, setLayersTarget] = useState<Image | null>(null)
  const [removeForce, setRemoveForce] = useState(false)
  const [cleanupTarget, setCleanupTarget] = useState<'dangling' | 'unused' | 'builder' | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return images
    return images.filter(
      (img) =>
        img.repository.toLowerCase().includes(q) ||
        img.tag.toLowerCase().includes(q) ||
        img.id.toLowerCase().includes(q)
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
      onClick={() => setShowImport(true)}
    />
  )
  const createButton = (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={() => setShowPull(true)}>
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
            {!showEmptyAction && importButton}
            <ToolbarButton
              icon={ListChecks}
              label={pulling ? t('ui.images.pulling') : push.isPending ? t('ui.images.pushing') : t('ui.images.check')}
              busy={check.isPending || pulling || push.isPending}
              disabled={refs.length === 0 || check.isPending || pulling || push.isPending}
              onClick={() => check.mutate()}
            />
          </ButtonGroup>
        }
        tools={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger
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
      <PageContent bleed>
        <ImageTable
          controls={controls}
          data={filtered}
          loading={isPending}
          error={error}
          latest={latest}
          view={view}
          updates={updates}
          renderActions={(img) => (
            <ImageActionsMenu
              image={img}
              onScan={() => runScan(imageRefLabel(img))}
              onReport={() => choose(imageRefLabel(img))}
              onRun={() => setRunTarget(imageRefLabel(img))}
              onTag={() => setTagTarget(img)}
              onPush={() => setPushTarget(imageRefLabel(img))}
              onPull={hasUpdate(updates, imageRefLabel(img)) ? () => pull(imageRefLabel(img)) : undefined}
              busy={
                uploading ||
                scanning ||
                check.isPending ||
                push.isPending ||
                pulling ||
                removeImage.isPending ||
                exportImage.isPending ||
                pruneDanglingImages.isPending ||
                pruneUnusedImages.isPending ||
                pruneBuilderCache.isPending
              }
              onExport={() => setExportTarget(img)}
              onLayers={() => setLayersTarget(img)}
              onInspect={() => setInspectTarget(img)}
              onRemove={() => {
                setRemoveForce(false)
                setRemoveTarget(img)
              }}
            />
          )}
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
        {tagTarget && <ImageTagDialog envId={envId} image={tagTarget} close={() => setTagTarget(null)} />}
      </DialogPresence>
      <DialogPresence>
        {runTarget && (
          <RunContainerDialog envId={envId} initialImage={runTarget} open onOpenChange={() => setRunTarget(null)} />
        )}
      </DialogPresence>
      <ConfirmDialog
        open={!!pushTarget}
        onOpenChange={() => setPushTarget(null)}
        title={t('ui.images.push')}
        description={t('ui.images.pushConfirm', { image: pushTarget })}
        confirmText={t('ui.images.push')}
        onConfirm={() => {
          if (pushTarget) push.mutate(pushTarget)
        }}
      />
      <DialogPresence>{showPull && <ImagePullDialog envId={envId} open onOpenChange={setShowPull} />}</DialogPresence>
      <DialogPresence>
        {showImport && <ImageImportDialog envId={envId} open onOpenChange={setShowImport} />}
      </DialogPresence>
      <DialogPresence>
        {exportTarget && (
          <ImageExportDialog
            envId={envId}
            image={exportTarget}
            open
            onOpenChange={(open) => {
              if (!open) setExportTarget(null)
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
