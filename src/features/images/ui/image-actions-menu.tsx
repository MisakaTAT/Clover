import { useTranslation } from 'react-i18next'
import {
  ArrowDownToLine,
  FileArchive,
  FileUp,
  Play,
  Tag,
  Upload,
  Layers,
  ScanLine,
  ScanSearch,
  Trash2,
} from 'lucide-react'
import { DropdownMenuContent, DropdownMenuItem } from '@/shared/ui/dropdown-menu'
import type { Image } from '@/types/app-bindings'

interface ImageActionsMenuProps {
  image: Image
  busy: boolean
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

  return (
    <DropdownMenuContent align="end" className="w-auto min-w-40">
      {onPull && (
        <DropdownMenuItem onClick={onPull} disabled={busy}>
          <ArrowDownToLine />
          {t('ui.images.pullUpdate')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={onRun} disabled={busy}>
        <Play />
        {t('ui.images.run')}
      </DropdownMenuItem>
      {onScan && (
        <DropdownMenuItem onClick={onScan} disabled={busy}>
          <ScanLine />
          {t('ui.security.scan')}
        </DropdownMenuItem>
      )}
      {onReport && (
        <DropdownMenuItem onClick={onReport} disabled={busy}>
          <FileUp />
          {t('ui.security.import')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={onTag} disabled={busy}>
        <Tag />
        {t('ui.images.tag')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onPush} disabled={busy || image.tag === '<none>'}>
        <Upload />
        {t('ui.images.push')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onExport} disabled={busy}>
        <FileArchive className="size-3.5" />
        {t('ui.common.export')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onLayers}>
        <Layers className="size-3.5" />
        {t('ui.images.layers')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onInspect}>
        <ScanSearch className="size-3.5" />
        {t('ui.workbench.inspect')}
      </DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onClick={onRemove} disabled={busy}>
        <Trash2 className="size-3.5" />
        {t('ui.common.delete')}
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}
