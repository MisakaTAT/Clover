import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Dialog, DialogContent } from '@/shared/components/dialog'
import { DialogHeaderBar } from '@/shared/components/dialog-header-bar'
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
  icon,
  headerActions,
  children,
  showHeader = true,
}: StandardFullScreenDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={fullScreenDialogContent} showCloseButton={false} zoom={false}>
        {showHeader ? (
          <DialogHeaderBar title={title} icon={icon} subtitle={subtitle} onClose={() => onOpenChange(false)}>
            {headerActions}
          </DialogHeaderBar>
        ) : null}
        {children}
      </DialogContent>
    </Dialog>
  )
}
