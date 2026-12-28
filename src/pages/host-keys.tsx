import { DialogPresence } from '@/shared/components/dialog-presence'
import { copyText } from '@/shared/lib/clipboard'
import { Expandable } from '@/shared/components/expandable'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, MoreHorizontal, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { KnownHostEntry } from '@/types/app-bindings'
import type { SshHost } from '@/features/environments/api/use-environments'
import { cardShell } from '@/shared/styles/variants'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Card } from '@/shared/ui/card'
import { SettingsGroup } from '@/pages/settings/settings-panel-shell'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { LoadingState, ConfirmDialog, EmptyState, SearchInput } from '@/shared/components'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useCreateIntent } from '@/shared/hooks/use-create-intent'
import { getErrorMessage } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import { useSshEnvironments } from '@/features/environments/api/use-environments'
import {
  useClearKnownHosts,
  useForgetHostKey,
  useForgetHostKeys,
  useHostKeyProbe,
  useKnownHosts,
  useTrustHostKey,
} from '@/features/host-keys/api/use-host-keys'
import { hostKeyId, matchEnvironments, probeEnvironmentId } from '@/features/host-keys/model/host-key'
import { HostKeyCard } from '@/features/host-keys/ui/host-key-card'
import HostKeyAddDialog from '@/features/host-keys/ui/host-key-add-dialog'

interface Row {
  entry: KnownHostEntry
  environments: SshHost[]
}

function OrphanGroup({
  count,
  expanded,
  cleaning,
  onToggle,
  onClear,
  children,
}: {
  count: number
  expanded: boolean
  cleaning: boolean
  onToggle: () => void
  onClear: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <Card className={cardShell}>
      <div className={cn('flex items-center gap-2 px-4 py-2.5', expanded && 'border-b')}>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <ChevronRight
            className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-90')}
          />
          <span className="text-compact text-muted-foreground tabular-nums">
            {t('ui.hostKeys.orphans', { count: String(count) })}
          </span>
        </button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          disabled={cleaning}
          onClick={onClear}
        >
          <Trash2 />
          {t('ui.hostKeys.cleanUp')}
        </Button>
      </div>
      <Expandable open={expanded}>
        <div className="divide-y">{children}</div>
      </Expandable>
    </Card>
  )
}

export default function HostKeysPage() {
  const { t } = useTranslation()
  const { data: entries = [], isPlaceholderData, error: hostsError } = useKnownHosts()
  const { data: environments = [], isPending, error: environmentsError } = useSshEnvironments()
  const error = hostsError ?? environmentsError
  const loading = isPlaceholderData || isPending
  const forget = useForgetHostKey()
  const forgetMany = useForgetHostKeys()
  const clear = useClearKnownHosts()
  const trust = useTrustHostKey()
  const { results, probe, clear: clearProbe } = useHostKeyProbe()

  const [showAdd, setShowAdd] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<KnownHostEntry | null>(null)
  const [showClearAll, setShowClearAll] = useState(false)
  const [showClearOrphans, setShowClearOrphans] = useState(false)
  const [orphansOpen, setOrphansOpen] = useState<boolean>()
  const [probingAll, setProbingAll] = useState(false)

  const openAdd = () => setShowAdd(true)
  useCreateIntent(openAdd)
  const [search, setSearch] = usePageSearch()

  const rows: Row[] = useMemo(
    () => entries.map((entry) => ({ entry, environments: matchEnvironments(entry, environments) })),
    [entries, environments]
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(({ entry, environments: matched }) =>
      `${entry.host}:${entry.port} ${entry.fingerprint} ${matched.map((s) => s.name).join(' ')}`
        .toLowerCase()
        .includes(q)
    )
  }, [rows, search])

  const linked = filtered.filter((row) => row.environments.length > 0)
  const orphans = filtered.filter((row) => row.environments.length === 0)
  const orphansExpanded = orphansOpen ?? linked.length === 0

  // 串行探测：每条都是一次真实 SSH 握手，并发会同时打满所有服务器
  async function probeAll() {
    setProbingAll(true)
    try {
      for (const { entry, environments: matched } of filtered) await probe(entry, probeEnvironmentId(entry, matched))
    } finally {
      setProbingAll(false)
    }
  }

  function handleTrust(entry: KnownHostEntry, fingerprint: string) {
    trust.mutate(
      { host: entry.host, port: entry.port, fingerprint },
      { onSuccess: () => clearProbe(hostKeyId(entry.host, entry.port)) }
    )
  }

  const renderCard = ({ entry, environments: matched }: Row) => (
    <HostKeyCard
      key={hostKeyId(entry.host, entry.port)}
      entry={entry}
      environments={matched}
      state={results[hostKeyId(entry.host, entry.port)]}
      probeDisabled={probingAll}
      onProbe={() => void probe(entry, probeEnvironmentId(entry, matched))}
      onCopy={() => void copyText(entry.fingerprint, t('ui.hostKeys.copied'))}
      onTrust={(fingerprint) => handleTrust(entry, fingerprint)}
      onDelete={() => setPendingDelete(entry)}
    />
  )

  const showEmptyAction = !error && !loading && !entries.length
  const addButton = (
    <Button variant={showEmptyAction ? 'default' : 'outline'} onClick={openAdd}>
      <Plus />
      {t('ui.hostKeys.addTitle')}
    </Button>
  )

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchInput
          pageSearch
          value={search}
          onChange={(next) => {
            setOrphansOpen(undefined)
            setSearch(next)
          }}
          className="min-w-0 flex-1 basis-48 @md:max-w-80"
          placeholder={t('ui.pageSearch.hostKeys')}
        />
        {!showEmptyAction && (
          <ButtonGroup className="ml-auto" aria-label={t('ui.settings.nav.sshSecurity')}>
            {addButton}
            {!error && !loading && !!entries.length && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  data-slot="button"
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t('ui.common.moreActions')}
                      title={t('ui.common.moreActions')}
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-36">
                  <DropdownMenuItem disabled={probingAll || !filtered.length} onClick={() => void probeAll()}>
                    <RefreshCw className={cn('size-3.5', probingAll && 'animate-spin')} />
                    {t('ui.hostKeys.probeAll')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => setShowClearAll(true)}>
                    <Trash2 className="size-3.5" />
                    {t('ui.hostKeys.clearAll')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </ButtonGroup>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(error)}
        </p>
      ) : loading ? (
        <LoadingState />
      ) : !entries.length ? (
        <EmptyState
          illustration="hostKeys"
          title={t('ui.hostKeys.emptyTitle')}
          description={t('ui.hostKeys.emptyBody')}
          action={addButton}
        />
      ) : filtered.length === 0 ? (
        <EmptyState illustration="search" title={t('ui.hostKeys.noMatch', { query: search })} />
      ) : (
        <div className="flex flex-col gap-4">
          {linked.length > 0 && <SettingsGroup>{linked.map(renderCard)}</SettingsGroup>}
          {orphans.length > 0 ? (
            <OrphanGroup
              count={orphans.length}
              expanded={orphansExpanded}
              cleaning={forgetMany.isPending}
              onToggle={() => setOrphansOpen(!orphansExpanded)}
              onClear={() => setShowClearOrphans(true)}
            >
              {orphans.map(renderCard)}
            </OrphanGroup>
          ) : null}
        </div>
      )}

      <DialogPresence>{showAdd && <HostKeyAddDialog onOpenChange={setShowAdd} />}</DialogPresence>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={t('ui.hostKeys.deleteTitle')}
        description={
          pendingDelete
            ? t('ui.hostKeys.deleteDesc', { host: pendingDelete.host, port: String(pendingDelete.port) })
            : ''
        }
        destructive
        confirmText={t('ui.common.delete')}
        onConfirm={() => {
          if (!pendingDelete) return
          forget.mutate({ host: pendingDelete.host, port: pendingDelete.port })
        }}
      />

      <ConfirmDialog
        open={showClearOrphans}
        onOpenChange={setShowClearOrphans}
        title={t('ui.hostKeys.cleanTitle')}
        description={t('ui.hostKeys.cleanDesc', { count: String(orphans.length) })}
        destructive
        confirmText={t('ui.hostKeys.cleanUp')}
        onConfirm={() => forgetMany.mutate(orphans.map(({ entry }) => ({ host: entry.host, port: entry.port })))}
      />

      <ConfirmDialog
        open={showClearAll}
        onOpenChange={setShowClearAll}
        title={t('ui.hostKeys.clearTitle')}
        description={t('ui.hostKeys.clearDesc', { count: String(entries.length) })}
        destructive
        confirmText={t('ui.hostKeys.clear')}
        onConfirm={() => clear.mutate()}
      />
    </>
  )
}
