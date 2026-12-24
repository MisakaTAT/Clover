import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { X } from 'lucide-react'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { DialogAction } from '@/shared/components/dialog-action'
import { fullScreenDialogContent } from '@/shared/styles/variants'

interface StandardFullScreenDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void

  title: ReactNode
  subtitle?: ReactNode
  icon?: LucideIcon
  headerActions?: ReactNode

  children: ReactNode

  showHeader?: boolean
}

export function StandardFullScreenDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  icon: Icon,
  headerActions,
  children,
  showHeader = true,
}: StandardFullScreenDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={fullScreenDialogContent} showCloseButton={false} zoom={false}>
        {showHeader ? (
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-card px-3">
            {Icon ? (
              <span className="flex shrink-0 text-primary [&_svg]:size-4">
                <Icon />
              </span>
            ) : null}
            <span className="mr-1 truncate text-sm leading-none font-semibold text-foreground">{title}</span>
            {subtitle ? <span className="mr-2 text-xs leading-none text-muted-foreground">{subtitle}</span> : null}

            <div className="ml-auto flex shrink-0 items-center gap-2">
              {headerActions}
              <DialogAction label={t('ui.common.close')} onClick={() => onOpenChange(false)}>
                <X />
              </DialogAction>
            </div>
          </div>
        ) : null}
        {children}
      </DialogContent>
    </Dialog>
  )
}
