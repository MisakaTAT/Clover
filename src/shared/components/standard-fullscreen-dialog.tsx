import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { X } from 'lucide-react'
import { Dialog, DialogContent } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={fullScreenDialogContent} showCloseButton={false} zoom={false}>
        {showHeader ? (
          <div className="flex h-11 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-3">
            {Icon ? (
              <span className="flex shrink-0 text-primary [&_svg]:size-4">
                <Icon />
              </span>
            ) : null}
            <span className="mr-1 text-sm leading-none font-semibold text-foreground">{title}</span>
            {subtitle ? <span className="mr-2 text-xs leading-none text-muted-foreground">{subtitle}</span> : null}

            {headerActions}

            <div className="ml-auto flex items-center gap-0">
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => onOpenChange(false)}>
                <X className="size-4" />
              </Button>
            </div>
          </div>
        ) : null}
        {children}
      </DialogContent>
    </Dialog>
  )
}
