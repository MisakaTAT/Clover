import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Undo2, type LucideIcon } from 'lucide-react'
import { ConfirmDialog, PageShell, PageContent } from '@/shared/components'
import { surfaceCard } from '@/shared/styles/variants'
import { Button } from '@/shared/ui/button'

export function SettingsPanelShell({ children }: { children: ReactNode }) {
  return (
    <PageShell>
      <PageContent innerClassName="@container flex min-h-full flex-col gap-4">{children}</PageContent>
    </PageShell>
  )
}

export function SettingsGroup({ children }: { children: ReactNode }) {
  return <section className={`divide-y ${surfaceCard}`}>{children}</section>
}

export function SettingsHeading({
  title,
  icon: Icon,
  action,
  description,
}: {
  title: string
  icon: LucideIcon
  action?: ReactNode
  description?: string
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {title}
        </h2>
        {description && <p className="text-xs leading-5 text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  )
}

export function SettingsActionRow({
  title,
  description,
  action,
  icon: Icon,
}: {
  title: ReactNode
  description?: ReactNode
  action: ReactNode
  icon?: LucideIcon
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 px-4 py-3.5">
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
        {Icon && <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
        <div className="min-w-0">
          <h2 className="text-sm font-medium">{title}</h2>
          {description && <div className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</div>}
        </div>
      </div>
      <div className="flex max-w-full min-w-0 items-center gap-2">{action}</div>
    </div>
  )
}

export function SettingsResetCard({
  description,
  onReset,
  disabled,
}: {
  description: string
  onReset: () => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const buttonLabel = t('ui.common.restoreDefaults')
  return (
    <SettingsGroup>
      <SettingsActionRow
        icon={Undo2}
        title={description}
        action={
          <Button type="button" variant="outline" onClick={() => setConfirming(true)} disabled={disabled}>
            {buttonLabel}
          </Button>
        }
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('ui.settings.reset.confirmTitle')}
        description={`${description}${t('ui.settings.reset.confirmSuffix')}`}
        confirmText={buttonLabel}
        destructive
        onConfirm={onReset}
      />
    </SettingsGroup>
  )
}
