import { AutoHeight } from '@/shared/components/expandable'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Dialog, DialogContent } from '@/shared/components/dialog'
import { DialogHeaderBar } from '@/shared/components/dialog-header-bar'
import { modalDialogContent } from '@/shared/styles/variants'
import { cn } from '@/shared/lib/utils'

interface StandardDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  subtitle?: ReactNode
  icon?: LucideIcon
  headerActions?: ReactNode
  children: ReactNode
  footer?: ReactNode

  widthClassName?: string
  heightClassName?: string
  bodyClassName?: string

  animateHeight?: boolean
  disableClose?: boolean
  showCloseButton?: boolean
}

export function StandardDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  icon,
  headerActions,
  children,
  footer,
  widthClassName = 'w-[520px]',
  heightClassName,
  bodyClassName,
  animateHeight = true,
  disableClose = false,
  showCloseButton = true,
}: StandardDialogProps) {
  const shouldAnimateHeight = animateHeight && !heightClassName

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && disableClose) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        className={cn(modalDialogContent, 'max-h-[80vh]', widthClassName, heightClassName, 'max-w-none!')}
        showCloseButton={false}
      >
        <DialogHeaderBar
          title={title}
          subtitle={subtitle}
          icon={icon}
          onClose={showCloseButton ? () => onOpenChange(false) : undefined}
          disableClose={disableClose}
        >
          {headerActions}
        </DialogHeaderBar>
        {shouldAnimateHeight ? (
          <AutoHeight className="flex-auto" innerClassName={cn('p-4', bodyClassName)}>
            {children}
          </AutoHeight>
        ) : (
          <div className={cn('min-h-0 flex-auto overflow-auto p-4', bodyClassName)}>{children}</div>
        )}

        {footer ? (
          <div className="shrink-0 border-t border-border bg-muted/30 px-4 py-3 dark:bg-surface-subtle/70">
            {footer}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
