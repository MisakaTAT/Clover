import { createContext, useContext } from 'react'

// A conditional dialog needs its last props until Base UI completes the exit.
export const DialogExitContext = createContext<(() => void) | null>(null)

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
