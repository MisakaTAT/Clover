import { createContext, useContext, useState, type ReactElement } from 'react'
import { prefersReducedMotion } from '@/shared/lib/motion'

// A conditional dialog needs its last props until Base UI completes the exit.
export const DialogExitContext = createContext<(() => void) | null>(null)

export function DialogPresence({ children }: { children: ReactElement | null | undefined | false | '' | 0 }) {
  const [last, setLast] = useState<ReactElement | null>(null)
  if (children && last !== children) setLast(children)
  if (!children && (!last || !Element.prototype.getAnimations || prefersReducedMotion())) {
    if (last) setLast(null)
    return null
  }

  return (
    <DialogExitContext.Provider value={children ? null : () => setLast(null)}>
      {children || last}
    </DialogExitContext.Provider>
  )
}

export function useDialogExit() {
  const done = useContext(DialogExitContext)
  return done
    ? {
        open: false,
        onOpenChangeComplete: (open: boolean) => {
          if (!open) done()
        },
      }
    : {}
}
