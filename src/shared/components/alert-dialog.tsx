import type { ComponentProps } from 'react'
import { DialogExitContext, useDialogExit } from '@/shared/lib/dialog-exit'
import {
  AlertDialog as BaseAlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent as BaseAlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal as BaseAlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/shared/ui/alert-dialog'

function AlertDialog(props: ComponentProps<typeof BaseAlertDialog>) {
  return <BaseAlertDialog {...props} {...useDialogExit()} />
}

function AlertDialogPortal(props: ComponentProps<typeof BaseAlertDialogPortal>) {
  return (
    <DialogExitContext.Provider value={null}>
      <BaseAlertDialogPortal {...props} />
    </DialogExitContext.Provider>
  )
}

function AlertDialogContent({ children, ...props }: ComponentProps<typeof BaseAlertDialogContent>) {
  return (
    <BaseAlertDialogContent {...props}>
      <DialogExitContext.Provider value={null}>{children}</DialogExitContext.Provider>
    </BaseAlertDialogContent>
  )
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
}
