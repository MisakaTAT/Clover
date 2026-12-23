import { DialogPresence } from '@/shared/components/dialog-presence'
import { useCallback, useState, type ReactNode } from 'react'
import { useLocation } from 'wouter'
import { useTranslation } from 'react-i18next'
import { ChevronDown, FileInput, Folder, Plus, ScanSearch } from 'lucide-react'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { useDeleteEnvironment, type EnvironmentHealth } from '@/features/environments/api/use-environments'
import {
  defaultEnvironmentFormValues,
  environmentAddress,
  sshConfigToFormValues,
  type Environment,
  type EnvironmentFormValues,
} from '@/features/environments/model/environment-schema'
import { EnvironmentFormDialog } from '@/features/environments/ui/environment-form-dialog'
import { EnvironmentRow } from '@/features/environments/ui/environment-row'
import { SshConfigImportDialog } from '@/features/environments/ui/ssh-config-import-dialog'
import { environmentPath } from '@/shared/lib/app-router'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { ConfirmDialog, PageContent, FilterSelect, SearchInput, EmptyState } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'

type Status = 'all' | EnvironmentHealth['status']

interface EnvironmentsProps {
  defaultId: string
  onDefaultChange: (id: string) => void
  forwardStatus: ReactNode
}

export default function Environments({ defaultId, onDefaultChange, forwardStatus }: EnvironmentsProps) {
  const { t } = useTranslation()
  const [, navigate] = useLocation()
  const { environments, health } = useEnvironmentContext()
  const remove = useDeleteEnvironment()
  const [deleting, setDeleting] = useState<Environment>()
  const [form, setForm] = useState<{ environment?: Environment; initialValues?: EnvironmentFormValues }>()
  const [importing, setImporting] = useState(false)
  const [search, setSearch] = usePageSearch()
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState<Status>('all')
  const openAdd = useCallback(() => setForm({}), [])
  const detect = () => setForm({ initialValues: { ...defaultEnvironmentFormValues(), name: t('ui.env.localDocker') } })
  useCreateIntent(openAdd)
  useCreateIntent(() => setForm({ initialValues: { ...defaultEnvironmentFormValues(), kind: 'ssh' } }), 'ssh')
  const filter = search.trim().toLowerCase()
  const counts = { all: 0, online: 0, offline: 0, checking: 0 }
  const groups = new Map<string, Environment[]>()
  for (const env of environments) {
    if (kind && env.connection.kind !== kind) continue
    if (filter) {
      const text = [env.name, environmentAddress(env), env.group_name, ...env.tags].join(' ')
      if (!text.toLowerCase().includes(filter)) continue
    }
    const state = health.get(env.id)?.status ?? 'checking'
    counts.all++
    counts[state]++
    if (status !== 'all' && state !== status) continue
    const group = env.group_name || ''
    const items = groups.get(group)
    if (items) items.push(env)
    else groups.set(group, [env])
  }

  const add = (
    <Button variant={environments.length ? 'outline' : 'default'} onClick={openAdd}>
      <Plus />
      {t('ui.env.add')}
    </Button>
  )

  return (
    <>
      {environments.length > 0 && (
        <div className="motion-enter flex shrink-0 flex-wrap items-center gap-3 px-4 pt-4">
          <div
            role="group"
            aria-label={t('ui.env.status')}
            className="flex max-w-full min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5"
          >
            {(
              [
                ['all', t('ui.env.all')],
                ['online', t('ui.env.online')],
                ['offline', t('ui.env.offline')],
                ['checking', t('ui.env.checking')],
              ] as const
            ).map(([key, label]) =>
              key === 'checking' && !counts.checking && status !== key ? null : (
                <Button
                  key={key}
                  size="sm"
                  variant="ghost"
                  aria-pressed={status === key}
                  className="gap-2 rounded-md text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground"
                  onClick={() => setStatus(key)}
                >
                  {label}
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">{counts[key]}</span>
                </Button>
              )
            )}
          </div>
          <div className="ml-auto">{forwardStatus}</div>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 max-[72rem]:w-full">
            <SearchInput
              pageSearch
              name="environment-search"
              value={search}
              onChange={setSearch}
              className="w-80 min-w-0 max-sm:w-full sm:max-[72rem]:flex-1"
              placeholder={t('ui.env.searchAll')}
            />
            <FilterSelect
              label={t('ui.env.type')}
              value={kind}
              size="default"
              onValueChange={setKind}
              options={[
                { value: '', label: t('ui.env.allTypes') },
                { value: 'local', label: t('ui.env.local') },
                { value: 'ssh', label: t('ui.env.ssh') },
                { value: 'tcp_tls', label: t('ui.env.tcpTls') },
              ]}
            />
            <ButtonGroup aria-label={t('ui.env.add')}>
              {add}
              <DropdownMenu>
                <DropdownMenuTrigger
                  data-slot="button"
                  render={
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={t('ui.common.moreActions')}
                      title={t('ui.common.moreActions')}
                    />
                  }
                >
                  <ChevronDown />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto">
                  <DropdownMenuItem onClick={detect}>
                    <ScanSearch />
                    {t('ui.env.detect')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setImporting(true)}>
                    <FileInput />
                    {t('ui.env.import')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ButtonGroup>
          </div>
        </div>
      )}
      {!environments.length ? (
        <PageContent className="py-0">
          <EmptyState
            illustration="environments"
            title={t('ui.env.empty')}
            description={t('ui.env.emptyBody')}
            action={add}
            secondaryActions={
              <>
                <Button size="sm" variant="ghost" onClick={detect}>
                  <ScanSearch />
                  {t('ui.env.detect')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setImporting(true)}>
                  <FileInput />
                  {t('ui.env.import')}
                </Button>
              </>
            }
          />
        </PageContent>
      ) : (
        <PageContent className="space-y-4">
          {!groups.size && (
            <EmptyState
              illustration="search"
              title={t('ui.common.noMatch')}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch('')
                    setKind('')
                    setStatus('all')
                  }}
                >
                  {t('ui.filter.clear')}
                </Button>
              }
            />
          )}
          {Array.from(groups, ([group, items]) => (
            <section key={group} aria-label={group || t('ui.env.ungrouped')} className="space-y-2">
              {(group || groups.size > 1) && (
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Folder className="size-3.5 shrink-0" />
                  <span className="truncate" title={group}>
                    {group || t('ui.env.ungrouped')}
                  </span>
                  <span className="font-normal tabular-nums">{items.length}</span>
                </div>
              )}
              <div className="@container divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                {items.map((env) => (
                  <EnvironmentRow
                    key={env.id + ':' + env.updated_at}
                    env={env}
                    isDefault={defaultId === env.id}
                    onToggleDefault={() => onDefaultChange(defaultId === env.id ? '' : env.id)}
                    deleting={remove.isPending}
                    onOpen={() => navigate(environmentPath(env.id))}
                    onOpenTerminal={() => navigate(environmentPath(env.id, 'terminal'))}
                    onEdit={() => setForm({ environment: env })}
                    onDelete={() => setDeleting(env)}
                  />
                ))}
              </div>
            </section>
          ))}
        </PageContent>
      )}
      <DialogPresence>{form && <EnvironmentFormDialog {...form} onClose={() => setForm(undefined)} />}</DialogPresence>
      <DialogPresence>
        {importing && (
          <SshConfigImportDialog
            onClose={() => setImporting(false)}
            onSelect={(host) => {
              setImporting(false)
              setForm({ initialValues: sshConfigToFormValues(host) })
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {deleting && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setDeleting(undefined)
            }}
            title={t('ui.env.deleteTitle')}
            description={t('ui.env.deleteBody', { name: deleting.name })}
            destructive
            confirmText={t('ui.common.delete')}
            onConfirm={() => remove.mutate(deleting.id)}
          />
        )}
      </DialogPresence>
    </>
  )
}
