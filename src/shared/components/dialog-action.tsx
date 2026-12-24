import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/button'

interface DialogActionProps {
  label: string
  children: ReactNode
  onClick: () => void
  disabled?: boolean
}

export function DialogAction({ label, children, onClick, disabled }: DialogActionProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
