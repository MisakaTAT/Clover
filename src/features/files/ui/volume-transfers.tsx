import { DialogPresence } from '@/shared/ui/dialog-presence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArchiveRestore, FileArchive, LoaderCircle } from 'lucide-react'
import { commands } from '@/types/app-bindings'
import { ConfirmDialog } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { toastAppError } from '@/shared/lib/errors'
import { pickDownloadPath, pickFile } from '@/shared/lib/file-dialogs'
import { Button } from '@/shared/ui/button'

interface Props {
  envId: string
  name: string
  compact?: boolean
  disabled?: boolean
  onRestored?: () => void
  onPending?: (pending: boolean) => void
}

export function VolumeTransfers({ envId, name, compact, disabled, onRestored, onPending }: Props) {
  const { t } = useTranslation()
  const [source, setSource] = useState<string | null>(null)
  const [busy, setBusy] = useState<'backup' | 'restore' | null>(null)
  async function run(kind: 'backup' | 'restore') {
    setBusy(kind)
    onPending?.(true)
    try {
      if (kind === 'backup') {
        const path = await pickDownloadPath(name + '.tar.gz')
        if (!path) return
        await commands.backupVolumeTarGz(envId, name, path)
        toast.success(t('ui.files.backedUp'))
      } else if (source) {
        await commands.restoreVolumeArchive(envId, name, source)
        onRestored?.()
        toast.success(t('ui.files.restored'))
      } else {
        setSource(
          await pickFile({ title: t('ui.files.restore'), filters: [{ name: 'Tar', extensions: ['tar', 'gz'] }] })
        )
      }
    } catch (e) {
      toastAppError(e)
    } finally {
      setBusy(null)
      onPending?.(false)
    }
  }
  return (
    <>
      {(['backup', 'restore'] as const).map((kind) => {
        const Icon = busy === kind ? LoaderCircle : kind === 'backup' ? FileArchive : ArchiveRestore
        const label = kind === 'backup' ? t('ui.files.backup') : t('ui.files.restore')
        return (
          <Button
            key={kind}
            variant={compact ? 'ghost' : 'outline'}
            size={compact ? 'icon-sm' : 'sm'}
            title={label}
            aria-label={label}
            disabled={disabled || !!busy}
            onClick={() => void run(kind)}
          >
            <Icon className={busy === kind ? 'animate-spin' : ''} />
            {!compact && label}
          </Button>
        )
      })}
      <DialogPresence>
        {source && (
          <ConfirmDialog
            open
            destructive
            title={t('ui.files.restore')}
            description={t('ui.files.restoreConfirm', { name })}
            onOpenChange={(open) => {
              if (!open) setSource(null)
            }}
            onConfirm={() => run('restore')}
          />
        )}
      </DialogPresence>
    </>
  )
}
