import { Expandable } from '@/shared/components/expandable'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Check, CircleAlert } from 'lucide-react'
import { commands, type BatchContainerAction, type BatchActionItemResult, type Container } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { qk } from '@/shared/api/query-keys'
import { getErrorMessage } from '@/shared/lib/errors'
import { batchState } from '@/shared/lib/batch-state'
import { TaskStatus } from '@/features/tasks/ui/task-status'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { ConfirmDialog } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { isActiveContainer } from '@/features/containers/lib/container-state'

export function BatchActions({ envId, rows, clear }: { envId: string; rows: Container[]; clear: () => void }) {
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState<Container[]>([])
  const [result, setResult] = useState<(BatchActionItemResult & { name: string })[]>([])
  const succeeded = result.filter((item) => item.success).length
  const batch = useInvalidatingMutation({
    mutationFn: ({ action, targets }: { action: BatchContainerAction; targets: Container[] }) =>
      commands.batchContainerAction(
        envId,
        targets.map((c) => c.id),
        action
      ),
    invalidate: [qk.containers(envId), qk.activity()],
    onSuccess: ({ items }, { targets }) => {
      const names = new Map(targets.map((c) => [c.id, c.name]))
      setResult(items.map((item) => ({ ...item, name: names.get(item.container_id) ?? item.container_id })))
      clear()
    },
  })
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
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={batch.isPending}
            aria-label={t('ui.common.cancel')}
            onClick={clear}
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
        open={result.length > 0}
        onOpenChange={() => setResult([])}
        title={
          <span className="flex items-center gap-2">
            {t('ui.workbench.results', { ok: succeeded, total: result.length })}
            {succeeded < result.length && <TaskStatus state={batchState(succeeded, result.length - succeeded)} />}
          </span>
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
