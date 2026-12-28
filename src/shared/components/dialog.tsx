import type { ComponentProps } from 'react'
import { DialogExitContext, useDialogExit } from '@/shared/lib/dialog-exit'
import {
  Dialog as BaseDialog,
  DialogClose,
  DialogContent as BaseDialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal as BaseDialogPortal,
  DialogTitle,
  DialogTrigger,
} from '@/shared/ui/dialog'

function Dialog(props: ComponentProps<typeof BaseDialog>) {
  return <BaseDialog {...props} {...useDialogExit()} />
}

function DialogPortal(props: ComponentProps<typeof BaseDialogPortal>) {
  return (
    <DialogExitContext.Provider value={null}>
      <BaseDialogPortal {...props} />
    </DialogExitContext.Provider>
  )
}

function DialogContent({
  children,
  zoom = true,
  ...props
}: ComponentProps<typeof BaseDialogContent> & { zoom?: boolean }) {
  return (
    <BaseDialogContent data-zoom={zoom ? undefined : 'false'} {...props}>
      <DialogExitContext.Provider value={null}>{children}</DialogExitContext.Provider>
    </BaseDialogContent>
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
