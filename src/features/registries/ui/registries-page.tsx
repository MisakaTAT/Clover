import { DialogPresence } from '@/shared/components/dialog-presence'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { qk } from '@/shared/api/query-keys'
import { commands, type RegistrySummary } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { LoadingState, ConfirmDialog, EmptyState, PageShell, PageContent, toast } from '@/shared/components'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { useRegistries } from '@/features/registries/api/use-registries'
import { registryFields } from '@/features/registries/model/registry-form'
import { RegistryCard } from '@/features/registries/ui/registry-card'
import { RegistryDialog } from '@/features/registries/ui/registry-dialog'

export function RegistriesPage() {
  const { t } = useTranslation()
  const list = useRegistries()
  // Keep cards in place when the API returns the new default first.
  const rows = [...(list.data ?? [])].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const [dialog, setDialog] = useState<RegistrySummary | 'new' | null>(null)
  const [removing, setRemoving] = useState<RegistrySummary | null>(null)
  const invalidate = [qk.registries()]
  const makeDefault = useInvalidatingMutation({
    mutationFn: (row: RegistrySummary) =>
      commands.updateRegistry(row.id, { ...registryFields(row), password: null, is_default: true }),
    invalidate,
  })
  const remove = useInvalidatingMutation({ mutationFn: (id: string) => commands.deleteRegistry(id), invalidate })
  const test = useInvalidatingMutation({
    mutationFn: (id: string) => commands.testRegistryConnection(id),
    onSuccess: ({ ok, message }) => {
      if (ok) toast.success(t('backend.registry.connected'))
      else toast.error(t(`backend.errors.${message}.message`, { defaultValue: message }))
    },
  })
  const busy = makeDefault.isPending || remove.isPending || test.isPending
  const testingId = test.isPending ? test.variables : undefined

  const add = () => setDialog('new')
  useCreateIntent(add)

  return (
    <PageShell>
      <PageContent className="text-sm">
        {list.isPending ? (
          <LoadingState />
        ) : list.error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-card px-4 py-3 text-destructive"
          >
            <span>{getErrorMessage(list.error)}</span>
            <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
              {t('ui.common.retry')}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            illustration="registry"
            title={t('ui.nav.registries')}
            description={t('ui.registries.empty')}
            action={
              <Button onClick={add}>
                <Plus />
                {t('ui.registries.add')}
              </Button>
            }
          />
        ) : (
          <ul
            aria-label={t('ui.nav.registries')}
            className="grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3"
          >
            {rows.map((row) => (
              <RegistryCard
                key={row.id}
                row={row}
                busy={busy}
                testing={testingId === row.id}
                onDefault={() => makeDefault.mutate(row)}
                onTest={() => test.mutate(row.id)}
                onEdit={() => setDialog(row)}
                onRemove={() => setRemoving(row)}
              />
            ))}
            <li>
              <Button
                variant="ghost"
                className="h-full w-full flex-col gap-2 rounded-xl border-dashed border-border text-muted-foreground hover:border-primary/50 hover:bg-primary/5 hover:text-primary"
                onClick={add}
              >
                <Plus className="size-5" />
                {t('ui.registries.add')}
              </Button>
            </li>
          </ul>
        )}
      </PageContent>
      <DialogPresence>
        {dialog && <RegistryDialog row={dialog === 'new' ? undefined : dialog} close={() => setDialog(null)} />}
      </DialogPresence>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={() => setRemoving(null)}
        title={t('ui.registries.remove', { name: removing?.name })}
        destructive
        confirmText={t('ui.common.delete')}
        onConfirm={() => {
          if (removing) remove.mutate(removing.id)
        }}
      />
    </PageShell>
  )
}
