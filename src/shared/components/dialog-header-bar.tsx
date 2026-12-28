import type { ReactNode } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DialogAction } from '@/shared/components/dialog-action'
import { DialogTitle } from '@/shared/components/dialog'

interface DialogHeaderBarProps {
  title: ReactNode
  subtitle?: ReactNode
  icon?: LucideIcon
  children?: ReactNode
  onClose?: () => void
  disableClose?: boolean
}

export function DialogHeaderBar({
  title,
  subtitle,
  icon: Icon,
  children,
  onClose,
  disableClose,
}: DialogHeaderBarProps) {
  const { t } = useTranslation()
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
      {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" />}
      <DialogTitle className="truncate text-base leading-none font-semibold text-foreground">{title}</DialogTitle>
      {subtitle && <span className="mr-2 shrink-0 text-xs leading-none text-muted-foreground">{subtitle}</span>}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {children != null && children !== false && (
          <>
            <div className="peer flex items-center gap-1.5 empty:hidden">{children}</div>
            {onClose && <span aria-hidden className="mx-0.5 h-4 w-px bg-border peer-empty:hidden" />}
          </>
        )}
        {onClose && (
          <DialogAction label={t('ui.common.close')} onClick={onClose} disabled={disableClose}>
            <X />
          </DialogAction>
        )}
      </div>
    </div>
  )
}
