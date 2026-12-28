import { MISSING_VALUE } from '@/shared/lib/format'
import { shortDigest } from '@/shared/lib/docker-image-ref'
import { Details } from '@/shared/components/expandable'
import { LoadingState } from '@/shared/components/loading-state'
import { useTranslation } from 'react-i18next'
import type { Image } from '@/types/app-bindings'
import { ChevronRight, Layers } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { getErrorMessage } from '@/shared/lib/errors'
import { useImageHistory } from '@/features/images/api/use-images'

interface ImageLayersDialogProps {
  envId: string
  image: Image
  onOpenChange: (open: boolean) => void
}

export default function ImageLayersDialog({ envId, image, onOpenChange }: ImageLayersDialogProps) {
  const { t } = useTranslation()
  const imageHistoryQuery = useImageHistory(envId, image.id)
  const layers = imageHistoryQuery.data
  const error = imageHistoryQuery.error ? getErrorMessage(imageHistoryQuery.error) : null

  return (
    <StandardDialog
      open
      onOpenChange={onOpenChange}
      title={t('ui.images.layers')}
      icon={Layers}
      widthClassName="w-[min(920px,94vw)]"
      heightClassName="h-[min(80vh,640px)]"
    >
      {error ? (
        <div className="text-sm text-destructive">{error}</div>
      ) : layers ? (
        layers.length > 0 ? (
          <div className="space-y-3">
            <div className="space-y-2">
              {layers.map((l, idx) => {
                const n = layers.length - idx
                const shortId = shortDigest(l.id) || MISSING_VALUE
                return (
                  <Details key={`${l.id}-${idx}`} className="group rounded-lg border bg-background/50 px-3 py-2">
                    <summary className="cursor-pointer list-none">
                      <div className="flex items-center justify-between gap-3 tabular-nums">
                        <div className="flex items-center gap-2">
                          <ChevronRight
                            aria-hidden
                            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 group-data-closing:rotate-0"
                          />
                          <span className="font-medium">#{n}</span>
                          <span className="font-mono text-xs text-muted-foreground">{shortId}</span>
                        </div>
                        <span className="text-xs text-muted-foreground">{l.size}</span>
                      </div>
                      <div
                        className="mt-1 line-clamp-1 pl-5.5 font-mono text-xs text-muted-foreground"
                        title={l.command || undefined}
                      >
                        {l.command || MISSING_VALUE}
                      </div>
                    </summary>
                    <div className="mt-2 grid gap-2 text-xs">
                      <div className="grid grid-cols-[6rem_1fr] gap-2">
                        <div className="text-muted-foreground">{t('ui.common.created')}</div>
                        <div className="tabular-nums">{l.created_at}</div>
                      </div>
                      <div className="grid grid-cols-[6rem_1fr] gap-2">
                        <div className="text-muted-foreground">{t('ui.images.colSize')}</div>
                        <div className="tabular-nums">{l.size}</div>
                      </div>
                      <div className="grid grid-cols-[6rem_1fr] gap-2">
                        <div className="text-muted-foreground">{t('ui.images.layerCommand')}</div>
                        <div className="font-mono break-all">{l.command || MISSING_VALUE}</div>
                      </div>
                      {l.comment ? (
                        <div className="grid grid-cols-[6rem_1fr] gap-2">
                          <div className="text-muted-foreground">{t('ui.images.layerComment')}</div>
                          <div className="break-all">{l.comment}</div>
                        </div>
                      ) : null}
                    </div>
                  </Details>
                )
              })}
            </div>
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">{t('ui.images.noLayers')}</div>
        )
      ) : (
        <LoadingState />
      )}
    </StandardDialog>
  )
}
