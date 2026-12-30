import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Router, useLocation, type AroundNavHandler } from 'wouter'
import { useTranslation } from 'react-i18next'
import { appLocation } from '@/shared/lib/app-router'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/shared/components/alert-dialog'
import { DraftSaveEnabled, NavigationGuard, type Blocker } from '@/shared/hooks/use-request-leave'

export function AppRouter({ children }: { children: ReactNode }) {
  const guard = useRef<Blocker | null>(null)
  const aroundNav: AroundNavHandler = (navigate, to, options) => {
    const proceed = () => navigate(to, options)
    if (guard.current) guard.current(proceed, to)
    else proceed()
  }
  return (
    <Router hook={appLocation.hook} searchHook={appLocation.searchHook} aroundNav={aroundNav}>
      <NavigationGuard value={guard}>{children}</NavigationGuard>
    </Router>
  )
}

export function UnsavedChanges({
  busy,
  onSave,
  autoSaveOnLeave = false,
}: {
  busy: boolean
  onSave?: (leave: () => void) => void
  autoSaveOnLeave?: boolean
}) {
  const { t } = useTranslation()
  const guard = useContext(NavigationGuard)
  const canSave = useContext(DraftSaveEnabled)
  const [path] = useLocation()
  const [leave, setLeave] = useState<(() => void) | null>(null)
  useLayoutEffect(() => {
    if (!guard) return
    guard.current = (proceed, to) => {
      if (to?.split(/[?#]/)[0] === path) proceed()
      else if (autoSaveOnLeave && onSave) {
        if (!busy) onSave(proceed)
      } else setLeave(() => proceed)
    }
    return () => {
      guard.current = null
    }
  }, [guard, path, autoSaveOnLeave, busy, onSave])

  return (
    <AlertDialog
      open={!!leave}
      onOpenChange={(open) => {
        if (!open) setLeave(null)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('ui.common.unsaved')}</AlertDialogTitle>
          <AlertDialogDescription>{t('ui.common.leaveWarning')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel variant="ghost">{t('ui.common.keepEditing')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setLeave(null)
              leave?.()
            }}
          >
            {t('ui.common.discard')}
          </AlertDialogAction>
          {onSave && canSave && (
            <AlertDialogAction
              disabled={busy}
              onClick={() => {
                setLeave(null)
                if (leave) onSave(leave)
              }}
            >
              {t('ui.common.saveAndLeave')}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
