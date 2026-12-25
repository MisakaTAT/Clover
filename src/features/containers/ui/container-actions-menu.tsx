import { useTranslation } from 'react-i18next'
import {
  BarChart2,
  Copy,
  Pencil,
  PanelTop,
  FileText,
  Folder,
  Pause,
  Play,
  RotateCw,
  ScanSearch,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/shared/ui/dropdown-menu'
import { isActiveContainer } from '@/features/containers/lib/container-state'
import type { ContainerAction } from '@/features/containers/api/use-containers'
import type { Container } from '@/types/app-bindings'

interface ContainerActionsMenuProps {
  container: Container
  busy?: boolean
  onAction: (action: Exclude<ContainerAction, 'remove'>) => void
  onDetails: (tab?: 'logs' | 'stats' | 'terminal' | 'files' | 'inspect') => void
  onEdit: (mode: 'recreate' | 'duplicate') => void
  onRemove: () => void
}

export function ContainerEditItems({
  onEdit,
  compose,
  disabled,
}: Pick<ContainerActionsMenuProps, 'onEdit'> & { disabled?: boolean; compose?: boolean }) {
  const { t } = useTranslation()
  return (
    <>
      {!compose && (
        <DropdownMenuItem onClick={() => onEdit('recreate')} disabled={disabled}>
          <Pencil />
          {t('ui.workbench.recreate')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => onEdit('duplicate')} disabled={disabled}>
        <Copy />
        {t('ui.workbench.duplicate')}
      </DropdownMenuItem>
    </>
  )
}

export function ContainerActionsMenu({
  container,
  busy,
  onAction,
  onRemove,
  onDetails,
  onEdit,
}: ContainerActionsMenuProps) {
  const { t } = useTranslation()
  const isRunning = container.state === 'running'
  const canStop = isActiveContainer(container.state)
  const primaryAction = container.state === 'paused' ? 'unpause' : canStop ? 'stop' : 'start'
  const disabled = Boolean(busy) || container.state === 'removing'

  return (
    <DropdownMenuContent align="end" className="w-auto min-w-40">
      <DropdownMenuItem onClick={() => onAction(primaryAction)} disabled={disabled}>
        {canStop ? <Square /> : <Play />}
        {t(`ui.containers.${primaryAction}`)}
      </DropdownMenuItem>
      {isRunning && (
        <DropdownMenuItem onClick={() => onAction('pause')} disabled={disabled}>
          <Pause />
          {t('ui.containers.pause')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => onAction('restart')} disabled={disabled}>
        <RotateCw />
        {t('ui.containers.restart')}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => onDetails()}>
        <PanelTop />
        {t('ui.common.details')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onDetails('logs')}>
        <FileText />
        {t('ui.containers.logs')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onDetails('terminal')} disabled={!isRunning}>
        <Terminal />
        {t('ui.containers.terminal')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onDetails('stats')} disabled={!isRunning}>
        <BarChart2 />
        {t('ui.containers.stats')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onDetails('files')}>
        <Folder />
        {t('ui.workbench.files')}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onDetails('inspect')}>
        <ScanSearch />
        {t('ui.workbench.inspect')}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <ContainerEditItems compose={!!container.stack} onEdit={onEdit} disabled={disabled} />
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onClick={onRemove} disabled={disabled}>
        <Trash2 />
        {t('ui.common.delete')}
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}
