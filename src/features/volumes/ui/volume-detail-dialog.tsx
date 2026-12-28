import { MISSING_VALUE } from '@/shared/lib/format'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { useTranslation } from 'react-i18next'
import { FolderOpen, ScanSearch } from 'lucide-react'
import { VolumeIcon } from '@/shared/lib/resource-icons'
import type { Volume } from '@/types/app-bindings'
import { VolumeTransfers } from '@/features/files/ui/volume-transfers'
import { AttachmentTable, ContainerLink, ResourceSummary } from '@/features/resources/ui/resource-detail'
import { LoadingState } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { TableHead, TableCell, TableRow } from '@/shared/components/table'
import { DialogAction } from '@/shared/components/dialog-action'

interface Props {
  envId: string
  volume?: Volume
  pending: boolean
  error: unknown
  retry: () => void
  onClose: () => void
  onBrowse: (name: string) => void
  onInspect: (volume: Volume) => void
}

export default function VolumeDetailDialog({
  envId,
  volume: v,
  pending,
  error,
  retry,
  onClose,
  onBrowse,
  onInspect,
}: Props) {
  const { t } = useTranslation()
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('ui.volumes.details')}
      icon={VolumeIcon}
      widthClassName="w-[min(720px,94vw)]"
      heightClassName="h-[min(80vh,560px)]"
      headerActions={
        v && !error && !pending ? (
          <>
            <DialogAction label={t('ui.files.browse')} onClick={() => onBrowse(v.name)}>
              <FolderOpen />
            </DialogAction>
            <VolumeTransfers compact name={v.name} />
            <DialogAction label={t('ui.workbench.inspect')} onClick={() => onInspect(v)}>
              <ScanSearch />
            </DialogAction>
          </>
        ) : undefined
      }
    >
      {pending ? (
        <LoadingState />
      ) : !v || error ? (
        <QueryErrorAlert {...(error ? { error } : { message: t('ui.volumes.missing') })} onRetry={retry} />
      ) : (
        <div className="space-y-5">
          <ResourceSummary resource={v}>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-md bg-muted/50 p-3 select-text">
              {v.stack && (
                <>
                  <dt className="text-muted-foreground">{t('ui.table.stack')}</dt>
                  <dd className="wrap-anywhere">{v.stack}</dd>
                </>
              )}
              <dt className="text-muted-foreground">{t('ui.table.mountpoint')}</dt>
              <dd className="font-mono wrap-anywhere">{v.mountpoint || MISSING_VALUE}</dd>
            </dl>
          </ResourceSummary>
          <AttachmentTable
            title={t('ui.workbench.mounts')}
            rows={v.mounts}
            searchText={(m) => [m.container_name, m.container_id, m.destination].join(' ')}
            headers={[
              <TableHead key="path" className="w-1/2">
                {t('ui.volumes.destination')}
              </TableHead>,
              <TableHead key="mode" className="w-24">
                {t('ui.volumes.mode')}
              </TableHead>,
            ]}
            renderRow={(m) => (
              <TableRow key={m.container_id + '@' + m.destination}>
                <TableCell className="max-w-0">
                  <ContainerLink envId={envId} id={m.container_id} name={m.container_name} />
                </TableCell>
                <TableCell className="font-mono wrap-anywhere whitespace-normal">
                  {m.destination || MISSING_VALUE}
                </TableCell>
                <TableCell>
                  {m.read_only === null
                    ? MISSING_VALUE
                    : m.read_only
                      ? t('ui.run.readOnly')
                      : t('ui.volumes.readWrite')}
                </TableCell>
              </TableRow>
            )}
          />
        </div>
      )}
    </StandardDialog>
  )
}
