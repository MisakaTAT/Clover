import { stackImages, type StackUpdates, type Target } from '@/features/stacks/api/use-stack-updates'
import { useTranslation } from 'react-i18next'
import { CircleArrowUp } from 'lucide-react'
import { imageUpdateKey, deploymentBadges, pendingImage } from '@/features/images/lib/image-updates'
import { ImageTaskDialog } from '@/features/images/ui/image-task-dialog'
import { useStackDetail } from '@/features/stacks/api/use-stacks'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { LoadingState, ToneBadge } from '@/shared/components'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { Button } from '@/shared/ui/button'

function StackUpdateConfirm({
  target: { stack, service, container },
  updates,
  close,
  run,
  disabled,
}: {
  target: Target
  updates: StackUpdates
  close: () => void
  run: ReturnType<typeof useStackOperation>['run']
  disabled: boolean
}) {
  const { t } = useTranslation()
  const detail = useStackDetail(stack.environment_id, stack.id)
  const data = detail.data
  const invalidService =
    !!service &&
    !!data &&
    (!data.services.includes(service) || (!!container && data.container_services[container] !== service))
  const services = service ? [service] : (data?.services ?? [])
  const { local, results } = updates
  const scope = data?.containers.filter((c) => !service || data.container_services[c.id] === service) ?? []
  const { localOnly } = stackImages(scope, updates)
  const images = new Map<string, Map<string, string>>()
  const pending = new Map<string, Set<string>>()
  if (data) {
    for (const c of data.containers) {
      const name = data.container_services[c.id]
      if (!name) continue
      const group = images.get(name) ?? new Map<string, string>()
      const key = imageUpdateKey(c.image)
      if (pendingImage(c, local.data)) {
        const keys = pending.get(name) ?? new Set<string>()
        keys.add(key)
        pending.set(name, keys)
      }
      group.set(key, c.image)
      images.set(name, group)
    }
  }
  const label = t(localOnly ? 'ui.images.apply' : service ? 'ui.stacks.updateService' : 'ui.stacks.pull')
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      icon={CircleArrowUp}
      title={label + ' · ' + stack.name + (service ? ' / ' + service : '')}
      widthClassName="w-[min(570px,94vw)]"
      animateHeight={false}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            {t('ui.common.cancel')}
          </Button>
          <Button
            disabled={disabled || !data || detail.isFetching || detail.isError || local.isFetching || invalidService}
            onClick={() => {
              const kind = localOnly ? 'apply_local' : 'pull'
              if (run(stack, service ? { kind, service } : { kind })) close()
            }}
          >
            {label}
          </Button>
        </div>
      }
    >
      {detail.isError ? (
        <QueryErrorAlert error={detail.error} onRetry={detail.refetch} />
      ) : invalidService ? (
        <p role="alert">{t('backend.errors.stack.service_invalid.message')}</p>
      ) : !data ? (
        <LoadingState />
      ) : (
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            {t(localOnly ? 'ui.stacks.applyConfirm' : service ? 'ui.stacks.serviceConfirm' : 'ui.stacks.updateConfirm')}
          </p>
          <table className="w-full table-fixed text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="w-1/4 pb-2 font-medium">{t('ui.stacks.serviceName')}</th>
                <th className="pb-2 font-medium">{t('ui.stacks.currentImage')}</th>
                <th className="w-28 pb-2 text-right font-medium">{t('ui.stacks.lastCheck')}</th>
              </tr>
            </thead>
            <tbody>
              {services.flatMap((name) =>
                [...(images.get(name)?.values() ?? [''])].map((image) => {
                  const key = imageUpdateKey(image)
                  const status = pending.get(name)?.has(key) ? 'pending' : image && results?.get(key)?.status
                  const badge = status && deploymentBadges[status]
                  return (
                    <tr key={name + '/' + image} className="border-t">
                      <td className="py-2 pr-2 wrap-anywhere">{name}</td>
                      <td className="py-2 wrap-anywhere">
                        {image ? (
                          <span className="font-mono">{image}</span>
                        ) : (
                          <span className="text-muted-foreground">{t('ui.stacks.noContainer')}</span>
                        )}
                      </td>
                      <td className="py-2 text-right">
                        {badge ? (
                          <ToneBadge tone={badge.tone} className={badge.badgeClass}>
                            {t(badge.label)}
                          </ToneBadge>
                        ) : (
                          <span className="text-muted-foreground">{t('ui.stacks.unchecked')}</span>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </StandardDialog>
  )
}

export function StackUpdateDialogs({
  updates,
  operation,
  intent,
  clearIntent,
  disabled,
}: {
  updates: StackUpdates
  intent?: Target
  clearIntent?: () => void
  operation: ReturnType<typeof useStackOperation>
  disabled: boolean
}) {
  const { check, setTarget } = updates
  const target = intent ?? updates.target
  return (
    <>
      <DialogPresence>
        {target && (
          <StackUpdateConfirm
            target={target}
            updates={updates}
            close={() => {
              setTarget(undefined)
              clearIntent?.()
            }}
            run={operation.run}
            disabled={disabled || check.checking}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {check.task && (
          <ImageTaskDialog
            task={check.task}
            close={check.close}
            retry={(request) => {
              if (request.kind === 'check') check.check(request.images)
            }}
          />
        )}
      </DialogPresence>
    </>
  )
}
