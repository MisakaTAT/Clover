import { taskStateLabels } from '@/features/tasks/model/tasks'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { statusLabels, sourceLabels } from '@/features/stacks/model/env-vars'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CircleArrowUp,
  ListChecks,
  Hammer,
  RefreshCw,
  Ellipsis,
  Rocket,
  PowerOff,
  GitBranch,
  Folder,
  LayoutGrid,
  Play,
  RotateCw,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Checkbox } from '@/shared/ui/checkbox'
import { ConfirmDialog, StatusLabel, ToolbarButton, toast } from '@/shared/components'
import { isActiveContainer } from '@/features/containers/lib/container-state'
import { stackImages, type StackUpdates } from '@/features/stacks/api/use-stack-updates'
import { commands, type Container, type StackSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { getErrorMessage } from '@/shared/lib/errors'
import { DeleteStackDialog } from '@/features/stacks/ui/delete-stack-dialog'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'

export function StackStatus({ stack }: { stack: StackSummary }) {
  const { t } = useTranslation()
  const Source = stack.source_type === 'git' ? GitBranch : stack.source_type === 'appstore' ? LayoutGrid : Folder
  const tone = { running: 'success', partial: 'warning', stopped: 'muted', empty: 'muted', unknown: 'warning' } as const
  return (
    <>
      <StatusLabel tone={tone[stack.status]}>
        {t(statusLabels[stack.status])}
        {stack.status === 'partial' && (
          <span className="font-medium">
            {stack.running_containers}/{stack.total_containers}
          </span>
        )}
      </StatusLabel>
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Source className="size-3.5" />
        {t(sourceLabels[stack.source_type])}
      </span>
    </>
  )
}

export function StackActions({
  stack,
  updates,
  containers,
  operation,
  onDeleted,
  onSaveAndDeploy,
  disabled = false,
  composeAvailable = true,
  compact = false,
}: {
  stack: StackSummary
  updates: StackUpdates
  containers: Container[]
  operation: ReturnType<typeof useStackOperation>
  onDeleted?: () => void
  onSaveAndDeploy?: () => void
  disabled?: boolean
  composeAvailable?: boolean
  compact?: boolean
}) {
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState(false)
  const [dialog, setDialog] = useState<'build' | 'down'>()
  const [checked, setChecked] = useState(false)
  const { current, run, setOpen } = operation
  const envId = stack.environment_id
  // Compose down also removes resources. Start and stop only affect existing containers.
  const power = useInvalidatingMutation({
    mutationKey: qk.stackDetail(envId, stack.id),
    mutationFn: async (kind: 'start' | 'stop') => {
      const { containers } = await commands.getStackDetail(envId, stack.id)
      const ids = containers
        .filter((c) => (kind === 'stop' ? isActiveContainer(c.state) : c.state === 'exited' || c.state === 'created'))
        .map((c) => c.id)
      if (!ids.length) return { items: [] }
      return commands.batchContainerAction(envId, ids, { kind })
    },
    invalidate: [qk.stacks(envId), qk.containers(envId), qk.dashboard(envId), qk.topology(envId)],
    onSuccess: ({ items }) => {
      if (!items.length) return
      const failed = items.filter((item) => !item.success)
      const message = t('ui.workbench.results', { ok: items.length - failed.length, total: items.length })
      if (failed.length)
        toast.error(message, {
          description: (
            <ul className="max-h-40 space-y-1 overflow-auto">
              {failed.map((item) => (
                <li key={item.container_id} className="flex flex-wrap items-baseline gap-x-2 wrap-anywhere">
                  <code>{item.container_id.slice(0, 12)}</code>
                  {item.error && <span>{getErrorMessage(item.error)}</span>}
                </li>
              ))}
            </ul>
          ),
        })
      else toast.success(message)
    },
  })
  const deployLabel = t(onSaveAndDeploy ? 'ui.stacks.redeploy' : 'ui.stacks.up')
  const busy = disabled || operation.busy || power.isPending
  const composeBusy = busy || !composeAvailable
  const { images, statuses, count, localOnly } = stackImages(containers, updates)
  const needsCheck = !count && statuses.some((status) => status !== 'up_to_date')
  const check = () => updates.check.check(images)
  const confirmUpdate = () => updates.setTarget({ stack })
  const updateDisabled = composeBusy || !!onSaveAndDeploy || updates.check.checking
  const controls = [
    ['start', Play, t('ui.containers.start')],
    ['stop', Square, t('ui.containers.stop')],
    ['restart', RotateCw, t('ui.containers.restart')],
  ] as const
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {current?.deployment.stackId === stack.id && (
        <Button
          variant="ghost"
          size={compact ? 'icon-sm' : 'icon'}
          title={t('ui.stacks.operation') + ' · ' + t(taskStateLabels[current.state])}
          className={current.state === 'failed' ? 'text-destructive' : operation.busy ? 'text-primary' : undefined}
          aria-label={t('ui.stacks.operation')}
          onClick={() => setOpen(true)}
        >
          <Terminal />
        </Button>
      )}
      <ButtonGroup aria-label={stack.name}>
        {controls.map(([action, Icon, label]) => (
          <ToolbarButton
            key={action}
            icon={Icon}
            label={label}
            iconOnly={compact}
            size={compact ? 'icon-sm' : 'default'}
            disabled={
              busy ||
              (action === 'restart' && !composeAvailable) ||
              (action === 'start' && stack.running_containers >= stack.total_containers) ||
              (action === 'stop' && !stack.running_containers)
            }
            onClick={() => (action === 'restart' ? void run(stack, { kind: action }) : power.mutate(action))}
          />
        ))}
      </ButtonGroup>
      {count > 0 ? (
        <ToolbarButton
          icon={CircleArrowUp}
          size={compact ? 'sm' : 'default'}
          label={t(localOnly ? 'ui.images.apply' : 'ui.stacks.pull')}
          className={
            localOnly
              ? '[&>svg]:text-amber-600 dark:[&>svg]:text-amber-400'
              : '[&>svg]:text-emerald-600 dark:[&>svg]:text-emerald-400'
          }
          disabled={updateDisabled}
          onClick={confirmUpdate}
        >
          <span className="text-xs text-muted-foreground tabular-nums">
            {t('ui.stacks.imageCount', { total: count })}
          </span>
        </ToolbarButton>
      ) : (
        needsCheck && (
          <ToolbarButton
            icon={ListChecks}
            iconOnly={compact}
            size={compact ? 'icon-sm' : 'default'}
            label={t('ui.images.check')}
            disabled={busy || !!onSaveAndDeploy || updates.check.checking}
            onClick={check}
          />
        )
      )}
      <ButtonGroup aria-label={deployLabel}>
        <Button
          variant="outline"
          size={compact ? 'icon-sm' : 'default'}
          title={deployLabel}
          aria-label={deployLabel}
          disabled={composeBusy}
          onClick={onSaveAndDeploy ?? (() => void run(stack, { kind: 'up', config: null }))}
        >
          <Rocket />
          {!compact && deployLabel}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            data-slot="button"
            disabled={busy || !!onSaveAndDeploy}
            render={
              <Button
                size={compact ? 'icon-sm' : 'icon'}
                variant="outline"
                title={t('ui.common.moreActions')}
                aria-label={t('ui.common.moreActions')}
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-max">
            {!needsCheck && images.length > 0 && (
              <DropdownMenuItem disabled={busy || updates.check.checking} onClick={check}>
                <ListChecks />
                {t('ui.images.check')}
              </DropdownMenuItem>
            )}
            {!count && (
              <DropdownMenuItem disabled={updateDisabled} onClick={confirmUpdate}>
                <CircleArrowUp />
                {t('ui.stacks.pull')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={composeBusy} onClick={() => void run(stack, { kind: 'force_up' })}>
              <RefreshCw />
              {t('ui.stacks.forceUp')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={composeBusy} onClick={() => setDialog('build')}>
              <Hammer />
              {t('ui.stacks.build')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={composeBusy}
              onClick={() => void run(stack, { kind: 'up', config: null, build: true })}
            >
              <Rocket />
              {t('ui.stacks.buildUp')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={composeBusy} variant="destructive" onClick={() => setDialog('down')}>
              <PowerOff />
              {t('ui.stacks.down')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
              <Trash2 />
              {t('ui.common.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
      {dialog && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setDialog(undefined)
              setChecked(false)
            }
          }}
          title={
            dialog === 'down'
              ? t('ui.stacks.downTitle', { name: stack.name })
              : t('ui.stacks.build') + ' · ' + stack.name
          }
          destructive={dialog === 'down'}
          confirmText={t(dialog === 'down' ? 'ui.stacks.down' : 'ui.stacks.build')}
          extra={
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={checked} onCheckedChange={setChecked} />
              {t(dialog === 'down' ? 'ui.stacks.volumes' : 'ui.stacks.noCache')}
            </label>
          }
          onConfirm={() => {
            if (!composeBusy)
              run(
                stack,
                dialog === 'down' ? { kind: 'down', remove_volumes: checked } : { kind: 'build', no_cache: checked }
              )
          }}
        />
      )}
      <DialogPresence>
        {deleting && (
          <DeleteStackDialog
            stack={stack}
            composeAvailable={composeAvailable}
            onClose={() => setDeleting(false)}
            onDeleted={() => {
              setDeleting(false)
              onDeleted?.()
            }}
          />
        )}
      </DialogPresence>
    </div>
  )
}
