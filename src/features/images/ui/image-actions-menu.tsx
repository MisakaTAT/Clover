import { useTranslation } from 'react-i18next'
import { Download, ShieldCheck, Play, Tag, Upload, Layers, MoreHorizontal, ScanSearch, Trash2 } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import type { Image } from '@/types/app-bindings'

interface ImageActionsMenuProps {
  image: Image
  busy?: boolean
  onScan?: () => void
  onReport?: () => void
  onRun: () => void
  onTag: () => void
  onPush: () => void
  onPull?: () => void
  onExport: () => void
  onLayers: () => void
  onInspect: () => void
  onRemove: () => void
}

export function ImageActionsMenu({
  image,
  onScan,
  onReport,
  onRun,
  onTag,
  onPush,
  onPull,
  busy,
  onExport,
  onLayers,
  onInspect,
  onRemove,
}: ImageActionsMenuProps) {
  const { t } = useTranslation()
  const disabled = Boolean(busy)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button type="button" variant="ghost" size="icon-sm" title={t('ui.common.moreActions')} />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        {onPull && (
          <DropdownMenuItem onClick={onPull} disabled={disabled}>
            <Download />
            {t('ui.images.pullUpdate')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={onRun} disabled={disabled}>
          <Play />
          {t('ui.images.run')}
        </DropdownMenuItem>
        {onScan && (
          <DropdownMenuItem onClick={onScan} disabled={disabled}>
            <ShieldCheck />
            {t('ui.security.scan')}
          </DropdownMenuItem>
        )}
        {onReport && (
          <DropdownMenuItem onClick={onReport} disabled={disabled}>
            <ShieldCheck />
            {t('ui.security.import')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={onTag} disabled={disabled}>
          <Tag />
          {t('ui.images.tag')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onPush} disabled={disabled || image.tag === '<none>'}>
          <Upload />
          {t('ui.images.push')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onExport} disabled={disabled}>
          <Download className="size-3.5" />
          {t('ui.common.export')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onLayers} disabled={disabled}>
          <Layers className="size-3.5" />
          Layers
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onInspect} disabled={disabled}>
          <ScanSearch className="size-3.5" />
          Inspect
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onRemove} disabled={disabled}>
          <Trash2 className="size-3.5" />
          {t('ui.common.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
