import { RowAction } from '@/features/resources/ui/row-actions'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArchiveRestore, FileArchive, LoaderCircle } from 'lucide-react'
import { commands } from '@/types/app-bindings'
import { ConfirmDialog } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { toastAppError } from '@/shared/lib/errors'
import { pickDownloadPath, pickFile } from '@/shared/lib/file-dialogs'
import { Button } from '@/shared/ui/button'

type Transfer = 'backup' | 'restore'
interface TransferScopeProps {
  envId: string
  children: ReactNode
  onRestored?: () => void
  onPending?: (pending: boolean) => void
}

const Transfers = createContext<{
  busy: Map<string, Transfer>
  run: (name: string, kind: Transfer, path?: string) => Promise<void>
} | null>(null)

// Virtual rows can unmount while a native file picker or a transfer is still active.
export function VolumeTransferScope({ envId, children, onRestored, onPending }: TransferScopeProps) {
  const { t } = useTranslation()
  const [source, setSource] = useState<{ name: string; path: string } | null>(null)
  const [busy, setBusy] = useState(() => new Map<string, Transfer>())
  async function run(name: string, kind: Transfer, archive?: string) {
    setBusy((prev) => new Map(prev).set(name, kind))
    onPending?.(true)
    try {
      if (kind === 'backup') {
        const path = await pickDownloadPath(name + '.tar.gz')
        if (!path) return
        await commands.backupVolumeTarGz(envId, name, path)
        toast.success(t('ui.files.backedUp'))
      } else if (archive) {
        await commands.restoreVolumeArchive(envId, name, archive)
        onRestored?.()
        toast.success(t('ui.files.restored'))
      } else {
        const path = await pickFile({
          title: t('ui.files.restore'),
          filters: [{ name: 'Tar', extensions: ['tar', 'gz'] }],
        })
        if (path) setSource({ name, path })
      }
    } catch (e) {
      toastAppError(e)
    } finally {
      setBusy((prev) => {
        const next = new Map(prev)
        next.delete(name)
        return next
      })
      onPending?.(false)
    }
  }
  return (
    <Transfers value={{ busy, run }}>
      {children}
      <DialogPresence>
        {source && (
          <ConfirmDialog
            open
            destructive
            title={t('ui.files.restore')}
            description={t('ui.files.restoreConfirm', { name: source.name })}
            onOpenChange={(open) => {
              if (!open) setSource(null)
            }}
            onConfirm={() => run(source.name, 'restore', source.path)}
          />
        )}
      </DialogPresence>
    </Transfers>
  )
}

export function VolumeTransfers({ name, compact, disabled }: { name: string; compact?: boolean; disabled?: boolean }) {
  const { t } = useTranslation()
  const transfers = useContext(Transfers)!
  const busy = transfers.busy.get(name)
  return (
    <>
      {(['backup', 'restore'] as const).map((kind) => {
        const Icon = busy === kind ? LoaderCircle : kind === 'backup' ? FileArchive : ArchiveRestore
        const label = kind === 'backup' ? t('ui.files.backup') : t('ui.files.restore')
        const icon = <Icon className={busy === kind ? 'animate-spin' : ''} />
        const props = { title: label, disabled: disabled || !!busy, onClick: () => void transfers.run(name, kind) }
        return compact ? (
          <RowAction key={kind} {...props}>
            {icon}
          </RowAction>
        ) : (
          <Button key={kind} variant="outline" size="sm" {...props}>
            {icon}
            {label}
          </Button>
        )
      })}
    </>
  )
}
