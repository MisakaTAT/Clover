import { useTranslation } from 'react-i18next'
import { Database, FolderOpen, ScanSearch } from 'lucide-react'
import type { Volume } from '@/types/app-bindings'
import { VolumeTransfers } from '@/features/files/ui/volume-transfers'
import { AttachmentTable, ContainerLink, DetailError, ResourceSummary } from '@/features/resources/ui/resource-detail'
import { LoadingState } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { TableHead, TableCell, TableRow } from '@/shared/components/table'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'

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
      icon={Database}
      widthClassName="w-[min(720px,94vw)]"
      headerActions={
        v && !error && !pending ? (
          <ButtonGroup>
            <Button size="sm" variant="outline" onClick={() => onBrowse(v.name)}>
              <FolderOpen />
              {t('ui.files.browse')}
            </Button>
            <VolumeTransfers name={v.name} />
            <Button size="icon-sm" variant="outline" title={t('ui.workbench.inspect')} onClick={() => onInspect(v)}>
              <ScanSearch />
            </Button>
          </ButtonGroup>
        ) : undefined
      }
    >
      {pending ? (
        <LoadingState className="min-h-32" />
      ) : !v || error ? (
        <DetailError message={error ? getErrorMessage(error) : t('ui.volumes.missing')} retry={retry} />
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
              <dd className="font-mono wrap-anywhere">{v.mountpoint || '—'}</dd>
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
                <TableCell className="font-mono wrap-anywhere whitespace-normal">{m.destination || '—'}</TableCell>
                <TableCell>
                  {m.read_only === null ? '—' : m.read_only ? t('ui.run.readOnly') : t('ui.volumes.readWrite')}
                </TableCell>
              </TableRow>
            )}
          />
        </div>
      )}
    </StandardDialog>
  )
}
