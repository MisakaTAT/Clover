import { taskStateLabels } from '@/features/tasks/model/tasks'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { statusLabels, sourceLabels } from '@/features/stacks/model/env-vars'
import { TemplateIcon } from '@/shared/lib/resource-icons'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CircleArrowUp,
  Compass,
  FileText,
  ListChecks,
  Hammer,
  RefreshCw,
  Ellipsis,
  Rocket,
  PowerOff,
  GitBranch,
  Folder,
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
import { ConfirmDialog, StatusLabel, ToneBadge, ToolbarButton, toast } from '@/shared/components'
import { cn } from '@/shared/lib/utils'
import { isActiveContainer } from '@/features/containers/lib/container-state'
import { stackImages, type StackUpdates } from '@/features/stacks/api/use-stack-updates'
import { commands, type Container, type StackSummary } from '@/types/app-bindings'
import { qk } from '@/shared/api/query-keys'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { getErrorMessage } from '@/shared/lib/errors'
import { batchToast } from '@/shared/lib/batch-state'
import { DeleteStackDialog } from '@/features/stacks/ui/delete-stack-dialog'
import { ForceRecreateDialog } from '@/features/stacks/ui/force-recreate-dialog'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'

export function StackStatus({
  stack,
  showSource = true,
  plain = false,
}: {
  stack: StackSummary
  showSource?: boolean
  plain?: boolean
}) {
  const { t } = useTranslation()
  const Source =
    stack.source_type === 'git'
      ? GitBranch
      : stack.source_type === 'appstore'
        ? TemplateIcon
        : stack.source_type === 'discovered'
          ? Compass
          : Folder
  const tone = { running: 'success', partial: 'warning', stopped: 'muted', empty: 'muted', unknown: 'warning' } as const
  const label = t(statusLabels[stack.status])
  return (
    <>
      {plain ? (
        <StatusLabel tone={tone[stack.status]}>{label}</StatusLabel>
      ) : (
        <ToneBadge tone={tone[stack.status]} dot>
          {label}
        </ToneBadge>
      )}
      {showSource && (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Source className="size-3.5" />
          {t(sourceLabels[stack.source_type])}
        </span>
      )}
    </>
  )
}

export function StackActions({
  stack,
  updates,
  containers,
  operation,
  onDeleted,
  onLogs,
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
  onLogs?: () => void
  onSaveAndDeploy?: () => void
  disabled?: boolean
  composeAvailable?: boolean
  compact?: boolean
}) {
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState(false)
  const [dialog, setDialog] = useState<'build' | 'down' | 'force'>()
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
    onSuccess: ({ items }, kind) => {
      if (!items.length) {
        toast.neutral(t('ui.tasks.skippedStatus'), {
          description: t(kind === 'start' ? 'ui.stacks.nothingToStart' : 'ui.stacks.nothingToStop'),
        })
        return
      }
      const failed = items.filter((item) => !item.success)
      const succeeded = items.length - failed.length
      const message = t('ui.workbench.results', { ok: succeeded, total: items.length })
      const notify = batchToast(succeeded, failed.length)
      if (failed.length)
        notify(message, {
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
      else notify(message)
    },
  })
  const deployLabel = t(onSaveAndDeploy ? 'ui.stacks.redeploy' : 'ui.stacks.up')
  const busy = disabled || operation.busy || power.isPending
  const composeBusy = busy || !composeAvailable || !stack.editable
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
  const running = stack.running_containers > 0
  const canStart = stack.running_containers < stack.total_containers
  const menuContent = (
    <DropdownMenuContent align="end" className="w-max">
      {compact && (
        <>
          {running && canStart && (
            <DropdownMenuItem disabled={busy} onClick={() => power.mutate('start')}>
              <Play />
              {t('ui.containers.start')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={composeBusy} onClick={() => void run(stack, { kind: 'restart' })}>
            <RotateCw />
            {t('ui.containers.restart')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      {(compact ? images.length > 0 : !needsCheck && images.length > 0) && (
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
      <DropdownMenuItem disabled={composeBusy} onClick={() => setDialog('force')}>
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
      {(stack.registered || stack.editable) && (
        <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
          <Trash2 />
          {t('ui.common.delete')}
        </DropdownMenuItem>
      )}
    </DropdownMenuContent>
  )
  return (
    <div
      className={cn(
        'flex items-center justify-end',
        compact ? 'flex-nowrap gap-0.5 whitespace-nowrap' : 'flex-wrap gap-2'
      )}
    >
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
      {compact ? (
        <>
          {count > 0 && (
            <button
              type="button"
              title={t(localOnly ? 'ui.images.apply' : 'ui.stacks.pull')}
              aria-label={t(localOnly ? 'ui.images.apply' : 'ui.stacks.pull')}
              disabled={updateDisabled}
              onClick={confirmUpdate}
              className={cn(
                'mr-1 inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 text-xs font-medium tabular-nums transition-colors disabled:pointer-events-none disabled:opacity-50',
                localOnly
                  ? 'border-amber-500/20 bg-amber-500/[0.06] text-amber-600 hover:bg-amber-500/12 dark:border-amber-400/20 dark:bg-amber-400/[0.08] dark:text-amber-300'
                  : 'border-emerald-500/20 bg-emerald-500/[0.06] text-emerald-600 hover:bg-emerald-500/12 dark:border-emerald-400/20 dark:bg-emerald-400/[0.08] dark:text-emerald-300'
              )}
            >
              <CircleArrowUp className="size-3.5 shrink-0" aria-hidden />
              <span>{count}</span>
            </button>
          )}
          {onLogs && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
              title={t('ui.containers.logs')}
              aria-label={t('ui.containers.logs')}
              onClick={onLogs}
            >
              <FileText />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground"
            title={t(running ? 'ui.containers.stop' : 'ui.containers.start')}
            aria-label={t(running ? 'ui.containers.stop' : 'ui.containers.start')}
            disabled={busy || (!running && !canStart)}
            onClick={() => power.mutate(running ? 'stop' : 'start')}
          >
            {running ? <Square /> : <Play />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground"
            title={deployLabel}
            aria-label={deployLabel}
            disabled={composeBusy}
            onClick={onSaveAndDeploy ?? (() => void run(stack, { kind: 'up', config: null }))}
          >
            <Rocket />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              data-slot="button"
              disabled={busy || !!onSaveAndDeploy}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-foreground"
                  title={t('ui.common.moreActions')}
                  aria-label={t('ui.common.moreActions')}
                />
              }
            >
              <Ellipsis />
            </DropdownMenuTrigger>
            {menuContent}
          </DropdownMenu>
        </>
      ) : (
        <>
          <ButtonGroup aria-label={stack.name}>
            {controls.map(([action, Icon, label]) => (
              <ToolbarButton
                key={action}
                icon={Icon}
                label={label}
                size="default"
                disabled={
                  busy ||
                  (action === 'restart' && !composeAvailable) ||
                  (action === 'start' && !canStart) ||
                  (action === 'stop' && !running)
                }
                onClick={() => (action === 'restart' ? void run(stack, { kind: action }) : power.mutate(action))}
              />
            ))}
          </ButtonGroup>
          {count > 0 ? (
            <ToolbarButton
              icon={CircleArrowUp}
              size="default"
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
                size="default"
                label={t('ui.images.check')}
                disabled={busy || !!onSaveAndDeploy || updates.check.checking}
                onClick={check}
              />
            )
          )}
          <ButtonGroup aria-label={deployLabel}>
            <Button
              variant="outline"
              size="default"
              title={deployLabel}
              aria-label={deployLabel}
              disabled={composeBusy}
              onClick={onSaveAndDeploy ?? (() => void run(stack, { kind: 'up', config: null }))}
            >
              <Rocket />
              {deployLabel}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                data-slot="button"
                disabled={busy || !!onSaveAndDeploy}
                render={
                  <Button
                    size="icon"
                    variant="outline"
                    title={t('ui.common.moreActions')}
                    aria-label={t('ui.common.moreActions')}
                  />
                }
              >
                <Ellipsis />
              </DropdownMenuTrigger>
              {menuContent}
            </DropdownMenu>
          </ButtonGroup>
        </>
      )}
      {dialog === 'force' && (
        <ForceRecreateDialog
          envId={envId}
          stack={stack.name}
          onClose={() => setDialog(undefined)}
          onConfirm={() => {
            if (!composeBusy && !onSaveAndDeploy) run(stack, { kind: 'force_up' })
          }}
        />
      )}
      {(dialog === 'build' || dialog === 'down') && (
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
