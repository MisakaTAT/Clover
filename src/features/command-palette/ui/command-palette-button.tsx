import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { Command } from 'lucide-react'
import { useAppSettings } from '@/app/settings-store'
import { formatHotkeyLabel } from '@/shared/lib/hotkeys'
import { Tooltip } from '@/shared/components/tooltip'
import { Button } from '@/shared/ui/button'
import { OpenCommandPalette } from '@/features/command-palette/model/palette-context'

export function CommandPaletteButton({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation()
  const { settings } = useAppSettings()
  const open = useContext(OpenCommandPalette)
  const hotkey = settings.hotkeys.commandPalette

  return (
    <Tooltip content={t('ui.palette.title')} shortcut={hotkey ? formatHotkeyLabel(hotkey) : undefined} side="right">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('ui.palette.title')}
        onClick={() => {
          onClose?.()
          open()
        }}
      >
        <Command />
      </Button>
    </Tooltip>
  )
}
