import { createContext, useContext, type RefObject } from 'react'

export type Blocker = (proceed: () => void, destination?: string) => void
export const DraftSaveEnabled = createContext(true)
export const NavigationGuard = createContext<RefObject<Blocker | null> | null>(null)

// File switches and dialog closes can discard the same draft as route changes.
export function useRequestLeave() {
  const guard = useContext(NavigationGuard)
  return (proceed: () => void) => {
    if (guard?.current) guard.current(proceed)
    else proceed()
  }
}
