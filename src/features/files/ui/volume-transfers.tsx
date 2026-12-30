import type { FileTargetIdentity } from '@/types/app-bindings'
import { RowAction } from '@/features/resources/ui/row-actions'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { createContext, useContext, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArchiveRestore, FileArchive, LoaderCircle } from 'lucide-react'
import { ConfirmDialog } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { DropdownMenuItem } from '@/shared/ui/dropdown-menu'

import { useVolumeTransferActions, type ActiveTransfer } from '@/features/files/api/use-transfers'

interface TransferScopeProps {
  envId: string
  identity?: FileTargetIdentity
  busy: Map<string, ActiveTransfer>
  children: ReactNode
  onRestored?: () => void
}

const Transfers = createContext<{
  busy: Map<string, ActiveTransfer>
  run: ReturnType<typeof useVolumeTransferActions>['run']
} | null>(null)

export function VolumeTransferScope({ envId, busy, children, onRestored, identity }: TransferScopeProps) {
  const { t } = useTranslation()
  const { source, clearSource, run } = useVolumeTransferActions(envId, onRestored, identity)
  return (
    <Transfers value={{ busy, run }}>
      {children}
      <DialogPresence>
        {source && (
          <ConfirmDialog
            open
            destructive
            title={t('ui.files.restore')}
            description={
              <span className="wrap-anywhere">
                {t('ui.files.restoreConfirm', { name: source.name, archive: source.path.split(/[\\/]/).pop() })}
              </span>
            }
            confirmText={t('ui.files.restore')}
            onOpenChange={(open) => {
              if (!open) clearSource()
            }}
            onConfirm={() => run(source.name, 'restore', source)}
          />
        )}
      </DialogPresence>
    </Transfers>
  )
}

export function VolumeTransfers({
  name,
  compact,
  menu,
  disabled,
}: {
  name: string
  compact?: boolean
  menu?: boolean
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const transfers = useContext(Transfers)!
  const busy = transfers.busy.get(name)
  return (
    <>
      {(['backup', 'restore'] as const).map((kind) => {
        const Icon = busy === kind ? LoaderCircle : kind === 'backup' ? FileArchive : ArchiveRestore
        const label = kind === 'backup' ? t('ui.files.backup') : t('ui.files.restore')
        const icon = <Icon className={busy === kind ? 'animate-spin' : ''} />
        const props = { title: label, disabled: disabled || !!busy, onClick: () => transfers.run(name, kind) }
        if (menu) {
          return (
            <DropdownMenuItem key={kind} disabled={props.disabled} onClick={props.onClick}>
              {icon}
              {label}
            </DropdownMenuItem>
          )
        }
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
