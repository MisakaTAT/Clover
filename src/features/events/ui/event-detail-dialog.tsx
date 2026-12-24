import { useTranslation } from 'react-i18next'
import { ArrowUpRight, CircleDot } from 'lucide-react'
import { ContainerIcon, ImageIcon, NetworkIcon, VolumeIcon } from '@/shared/lib/resource-icons'
import type { DockerEvent } from '@/types/app-bindings'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'

interface Props {
  event: DockerEvent
  onClose: () => void
  onOpenResource: () => void
}

const icons = {
  container: ContainerIcon,
  image: ImageIcon,
  network: NetworkIcon,
  volume: VolumeIcon,
} as const

export function EventDetailDialog({ event, onClose, onOpenResource }: Props) {
  const { t } = useTranslation()
  const Icon = icons[event.event_type as keyof typeof icons] ?? CircleDot
  const resourceName = event.actor_name || event.actor_image || event.actor_id
  const canOpen =
    event.event_type === 'image'
      ? Boolean(resourceName)
      : Boolean(event.actor_name || event.actor_id) && ['container', 'network', 'volume'].includes(event.event_type)
  const fields = [
    [t('ui.events.colType'), event.event_type_label || event.event_type],
    [t('ui.events.colAction'), event.action],
    [t('ui.events.colTime'), event.time],
    [t('ui.common.name'), event.actor_name],
    [t('ui.events.colImage'), event.actor_image],
    ['ID', event.actor_id],
    [t('ui.events.scope'), event.scope],
    [t('ui.events.colDetail'), event.detail],
  ].filter(([, value]) => value)
  const { attributes } = event

  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={
        <span className="block max-w-[min(52vw,22rem)] truncate" title={resourceName || event.event_type_label}>
          {resourceName || event.event_type_label}
        </span>
      }
      icon={Icon}
      widthClassName="w-[min(640px,94vw)]"
      footer={
        canOpen ? (
          <div className="flex justify-end">
            <Button size="sm" onClick={onOpenResource}>
              {t('ui.events.openResource')}
              <ArrowUpRight />
            </Button>
          </div>
        ) : undefined
      }
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 text-sm">
        {fields.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd
              className={
                label === 'ID'
                  ? 'font-mono text-xs wrap-anywhere select-text'
                  : 'wrap-anywhere whitespace-pre-wrap select-text'
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {attributes.length > 0 && (
        <section className="mt-5 border-t border-border pt-4">
          <h3 className="mb-3 text-sm font-medium">{t('ui.events.attributes')}</h3>
          <dl className="grid grid-cols-[minmax(0,35%)_minmax(0,1fr)] gap-x-5 gap-y-2 text-sm">
            {attributes.map(({ key, value }) => (
              <div key={key} className="contents">
                <dt className="wrap-anywhere text-muted-foreground select-text">{key}</dt>
                <dd className="font-mono text-xs wrap-anywhere whitespace-pre-wrap select-text">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </StandardDialog>
  )
}
