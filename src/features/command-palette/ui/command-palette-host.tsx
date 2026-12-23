import { DialogPresence } from '@/shared/components/dialog-presence'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useAppSettings } from '@/app/settings-store'
import { matchHotkey } from '@/shared/lib/hotkeys'
import { Dialog } from '@/shared/ui/dialog'
import { OpenCommandPalette } from '@/features/command-palette/model/palette-context'
import { CommandPalette } from '@/features/command-palette/ui/command-palette'

export function CommandPaletteHost({ children }: { children: ReactNode }) {
  const {
    settings: {
      hotkeys: { commandPalette },
    },
  } = useAppSettings()
  const [open, setOpen] = useState(false)
  const show = useCallback(() => setOpen(true), [])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || !matchHotkey(event, commandPalette)) return
      if (!open && document.querySelector('[role="alertdialog"], [role="dialog"]')) return
      event.preventDefault()
      setOpen((value) => !value)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [commandPalette, open])

  return (
    <OpenCommandPalette.Provider value={show}>
      {children}
      <DialogPresence>
        {open && (
          <Dialog open onOpenChange={setOpen}>
            <CommandPalette onClose={() => setOpen(false)} />
          </Dialog>
        )}
      </DialogPresence>
    </OpenCommandPalette.Provider>
  )
}
