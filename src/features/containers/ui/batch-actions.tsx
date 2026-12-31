import { Expandable } from '@/shared/components/expandable'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Check, CircleAlert, RotateCcw } from 'lucide-react'
import { commands, type BatchContainerAction, type Container } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { clearContainerReadings } from '@/shared/api/recent-metrics'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage } from '@/shared/lib/errors'
import { batchState } from '@/shared/lib/batch-state'
import { TaskStatus } from '@/features/tasks/ui/task-status'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { ConfirmDialog } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { isActiveContainer } from '@/features/containers/lib/container-state'

interface BatchActionsProps {
  envId: string
  rows: Container[]
  setSelected: (ids: Set<string>) => void
}

export function BatchActions({ envId, rows, setSelected }: BatchActionsProps) {
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState<Container[]>([])
  const batch = useInvalidatingMutation({
    mutationFn: async ({ action, targets }: { action: BatchContainerAction; targets: Container[] }, { client }) => {
      const { items } = await commands.batchContainerAction(
        envId,
        targets.map((c) => c.id),
        action
      )
      clearContainerReadings(
        client,
        envId,
        items.filter((item) => item.success).map((item) => item.container_id)
      )
      const names = new Map(targets.map((c) => [c.id, c.name]))
      const failed = new Set(items.filter((item) => !item.success).map((item) => item.container_id))
      const result = items.map((item) => ({ ...item, name: names.get(item.container_id) ?? item.container_id }))
      return { result, failed, action }
    },
    invalidate: [qk.containers(envId), qk.activity()],
    onSuccess: ({ failed }) => setSelected(failed),
  })
  const result = batch.data?.result ?? []
  const failed = batch.data?.failed.size ?? 0
  const succeeded = result.length - failed
  const retryTargets = rows.filter((row) => batch.data?.failed.has(row.id))
  function retryFailed() {
    const action = batch.data?.action
    if (!action || !retryTargets.length) return
    if (action.kind === 'remove') setDeleting(retryTargets)
    else batch.mutate({ targets: retryTargets, action })
  }
  return (
    <>
      <Expandable open={rows.length > 0} className="shrink-0">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-primary/5 px-4 py-2 text-xs tabular-nums">
          <strong className="mr-auto">{t('ui.workbench.selected', { count: String(rows.length) })}</strong>
          <ButtonGroup aria-label={t('ui.common.actions')}>
            {(['start', 'stop', 'restart'] as const).map((kind) => (
              <Button
                key={kind}
                size="sm"
                variant="outline"
                disabled={batch.isPending}
                onClick={() => batch.mutate({ targets: rows, action: { kind } })}
              >
                {t(`ui.containers.${kind}`)}
              </Button>
            ))}
          </ButtonGroup>
          <Button size="sm" variant="destructive" disabled={batch.isPending} onClick={() => setDeleting(rows)}>
            {t('ui.common.delete')}
          </Button>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={batch.isPending}
            aria-label={t('ui.common.cancel')}
            onClick={() => setSelected(new Set())}
          >
            <X />
          </Button>
        </div>
      </Expandable>
      <ConfirmDialog
        open={deleting.length > 0}
        onOpenChange={() => setDeleting([])}
        destructive
        title={t('ui.containers.deleteTitle')}
        description={t('ui.workbench.removeMany', { count: String(deleting.length) })}
        extra={
          <p className="-mr-3 max-h-36 overflow-y-auto overscroll-contain pr-3 text-sm break-all">
            {deleting.map((c) => c.name).join(', ')}
          </p>
        }
        confirmText={t('ui.common.delete')}
        onConfirm={() =>
          batch.mutate({
            targets: deleting,
            action: { kind: 'remove', force: deleting.some((c) => isActiveContainer(c.state)) },
          })
        }
      />
      <StandardDialog
        open={result.length > 0 && !deleting.length}
        onOpenChange={() => batch.reset()}
        title={
          <span className="flex items-center gap-2">
            {t('ui.workbench.results', { ok: succeeded, total: result.length })}
            {failed > 0 && <TaskStatus state={batchState(succeeded, failed)} />}
          </span>
        }
        footer={
          retryTargets.length > 0 && (
            <div className="flex justify-end">
              <Button variant="outline" size="sm" onClick={retryFailed}>
                <RotateCcw />
                {t('ui.workbench.retryFailed')}
              </Button>
            </div>
          )
        }
      >
        {result.map((item) => (
          <div key={item.container_id} className="flex items-start gap-2 border-b py-2 text-sm">
            {item.success ? (
              <Check className="size-4 text-emerald-500" />
            ) : (
              <CircleAlert className="size-4 text-destructive" />
            )}
            <strong className="break-all">{item.name}</strong>
            <span className="ml-auto text-right">
              {item.error ? getErrorMessage(item.error) : t('ui.workbench.success')}
            </span>
          </div>
        ))}
      </StandardDialog>
    </>
  )
}
