import { DialogPresence } from '@/shared/components/dialog-presence'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useStacks } from '@/features/stacks/api/use-stacks'
import { AppGrid } from '@/features/appstore/ui/app-grid'
import { getErrorMessage } from '@/shared/lib/errors'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { RefreshCw, Loader2, Settings2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { useApps, useAppStoreSync } from '@/features/appstore/api/use-appstore'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useAppSettings } from '@/app/settings-store'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { PageShell, PageToolbar, PageContent, ToolbarSearch, EmptyState, FilterSelect } from '@/shared/components'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { AppDetailDialog } from '@/features/appstore/ui/app-detail-dialog'
import { TagFilterBar } from '@/features/appstore/ui/tag-filter-bar'
import type { AppListItem, AppstoreSyncProgress } from '@/types/app-bindings'
import { APP_PATHS } from '@/shared/lib/app-router'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useStoredPreference } from '@/shared/lib/use-stored-preference'
import { pickAppShortDesc, pickAppTags } from '@/features/appstore/model/app-locale'
import { cn } from '@/shared/lib/utils'

export default function AppStorePage({ environment }: { environment: Environment }) {
  const { t, i18n } = useTranslation()
  const [location, navigate] = useLocation()
  const params = usePageParams()
  const { settings: appSettings } = useAppSettings()
  const { syncing, progress: syncPercent, start } = useAppStoreSync()
  const enabledSources = useMemo(
    () => appSettings.appstore.sources.filter((source) => source.enabled && source.repoUrl.trim()),
    [appSettings.appstore.sources]
  )
  const [selectedSourceId, setSelectedSourceId] = useStoredPreference('clover-appstore-source')
  const activeSourceId =
    enabledSources.find((source) => source.id === selectedSourceId)?.id ?? enabledSources[0]?.id ?? ''
  const { data: apps = [], isLoading, isFetching, error, refetch } = useApps(activeSourceId || null)
  const canInstall = environment.capabilities.host_shell
  const stacks = useStacks(environment.id, canInstall && !!apps.length)
  const [search, setSearch] = usePageSearch()
  const [selectedTags, setSelectedTags] = useState(() => new Set(params.getAll('tag')))
  const [selectedApp, setSelectedApp] = useState<{ app: AppListItem; mode: 'readme' | 'install' } | null>(null)

  const language = i18n.language

  const allTags = useMemo(() => {
    const tags = new Map<string, number>()
    for (const app of apps) {
      for (const tag of pickAppTags(app, language)) {
        tags.set(tag, (tags.get(tag) || 0) + 1)
      }
    }
    return Array.from(tags.entries()).sort((a, b) => b[1] - a[1])
  }, [apps, language])

  // A sync, a source change or a language switch can remove previously selected tags.
  useEffect(() => {
    if (isLoading || error) return
    const available = new Set(allTags.map(([tag]) => tag))
    setSelectedTags((old) => {
      const next = new Set([...old].filter((tag) => available.has(tag)))
      return next.size === old.size ? old : next
    })
  }, [allTags, isLoading, error])

  const filtered = useMemo(() => {
    let result = apps
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      result = result.filter(
        (app) =>
          app.name.toLowerCase().includes(q) ||
          app.key.toLowerCase().includes(q) ||
          pickAppShortDesc(app, language).toLowerCase().includes(q) ||
          Object.values(app.description).some((text) => text.toLowerCase().includes(q))
      )
    }
    if (selectedTags.size > 0) {
      result = result.filter((app) => pickAppTags(app, language).some((tag) => selectedTags.has(tag)))
    }
    return result
  }, [apps, search, selectedTags, language])

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => {
      const next = new Set(prev)
      if (next.has(tag)) next.delete(tag)
      else next.add(tag)
      return next
    })
  }

  function openStack(id: string, offset: number) {
    const filters = new URLSearchParams()
    if (search) filters.set('q', search)
    for (const tag of selectedTags) filters.append('tag', tag)
    if (offset) filters.set('scroll', String(offset))
    navigate(linkedDetailPath(environment.id, 'stacks', id, location, filters))
  }
  const isEmpty = apps.length === 0
  return (
    <PageShell>
      <PageToolbar
        right={
          <>
            {enabledSources.length > 0 && (
              <FilterSelect
                size="default"
                className="max-w-56 min-w-40"
                label={t('ui.appStore.selectSource')}
                placeholder={t('ui.appStore.selectSource')}
                value={activeSourceId}
                onValueChange={(id) => {
                  setSelectedTags(new Set())
                  setSelectedSourceId(id)
                }}
                disabled={syncing}
                options={enabledSources.map((source) => ({ value: source.id, label: source.name }))}
              />
            )}
            <ButtonGroup aria-label={t('ui.appStore.selectSource')}>
              {syncing ? (
                <SyncProgressPopover progress={syncPercent} initialSync={isEmpty} />
              ) : (
                !isEmpty && (
                  <Button variant="outline" onClick={() => start()} disabled={enabledSources.length === 0}>
                    <RefreshCw />
                    {t('ui.appStore.sync')}
                  </Button>
                )
              )}
              <Button
                size="icon"
                variant="outline"
                onClick={() => navigate(`${APP_PATHS.settings}?tab=appstore`)}
                aria-label={t('ui.appStore.openSettings')}
                title={t('ui.appStore.openSettings')}
              >
                <Settings2 />
              </Button>
            </ButtonGroup>
          </>
        }
      >
        <ToolbarSearch placeholder={t('ui.pageSearch.templates')} value={search} onChange={setSearch} />
        <TagFilterBar tags={allTags} selected={selectedTags} onToggle={toggleTag} />
      </PageToolbar>
      <PageContent bleed={!error && filtered.length > 0} loading={isLoading || (isFetching && isEmpty)}>
        {error ? (
          <EmptyState
            illustration="templates"
            title={t('ui.appStore.loadFailed')}
            description={<span role="alert">{getErrorMessage(error)}</span>}
            action={
              <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
                {t('ui.common.retry')}
              </Button>
            }
          />
        ) : !activeSourceId ? (
          <EmptyState
            illustration="templates"
            title={t('ui.appStore.selectSource')}
            action={
              <Button onClick={() => navigate(APP_PATHS.settings + '?tab=appstore')}>
                {t('ui.appStore.openSettings')}
              </Button>
            }
          />
        ) : isEmpty ? (
          <EmptyState
            illustration="templates"
            title={t(syncing ? 'ui.appStore.syncingTitle' : 'ui.appStore.notSyncedTitle')}
            description={t(syncing ? 'ui.appStore.firstSyncHint' : 'ui.appStore.notSyncedBody')}
            action={
              syncing ? (
                <SyncProgressBar progress={syncPercent} className="w-64 text-left" compact />
              ) : (
                <Button onClick={() => start()} disabled={!enabledSources.length}>
                  {t('ui.appStore.syncNow')}
                </Button>
              )
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState illustration="search" title={t('ui.appStore.noMatch')} />
        ) : (
          <AppGrid
            key={activeSourceId}
            apps={filtered}
            stacks={canInstall ? stacks.data : undefined}
            onOpen={(app, mode) => setSelectedApp({ app, mode })}
            onStack={openStack}
          />
        )}
      </PageContent>
      <DialogPresence>
        {selectedApp && (
          <AppDetailDialog
            key={JSON.stringify([environment.id, selectedApp.app.source_id, selectedApp.app.key])}
            sourceId={selectedApp.app.source_id}
            appKey={selectedApp.app.key}
            environment={environment}
            mode={selectedApp.mode}
            onClose={() => setSelectedApp(null)}
          />
        )}
      </DialogPresence>
    </PageShell>
  )
}

function SyncProgressBar({
  progress,
  className,
  compact = false,
}: {
  progress: AppstoreSyncProgress | null
  className?: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  const percent = progress ? Math.min(Math.max(Math.round(progress.percent ?? 0), 0), 100) : 0
  const hasStarted = !!progress && progress.total_objects > 0
  const detail = hasStarted
    ? t('ui.appStore.objectCount', { received: progress.received_objects, total: progress.total_objects })
    : t('ui.appStore.waitingRemote')
  const indexed =
    progress && progress.indexed_objects > 0 ? t('ui.appStore.indexed', { count: progress.indexed_objects }) : ''

  return (
    <div className={cn(compact ? 'space-y-3' : 'space-y-2', className)}>
      <div className={cn('flex items-end justify-between gap-3', compact ? 'justify-center' : '')}>
        {!compact ? <span className="text-xs text-muted-foreground">{t('ui.appStore.syncProgress')}</span> : null}
        <span className="shrink-0 text-sm font-medium text-foreground tabular-nums">{percent}%</span>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-muted/80">
        <div
          className={cn(
            'h-full rounded-full bg-primary duration-500 ease-out motion-safe:transition-[width]',
            hasStarted ? '' : 'opacity-0'
          )}
          style={{ width: `${percent}%` }}
        />
      </div>

      <p className={cn('text-[11px] text-muted-foreground', compact ? 'text-center' : '')}>
        {detail}
        {indexed}
      </p>
    </div>
  )
}

function SyncProgressPopover({
  progress,
  initialSync,
}: {
  progress: AppstoreSyncProgress | null
  initialSync: boolean
}) {
  const { t } = useTranslation()
  const percent = progress ? Math.min(Math.max(Math.round(progress.percent ?? 0), 0), 100) : 0

  return (
    <Popover>
      <PopoverTrigger data-slot="button" render={<Button variant="outline" aria-label={t('ui.appStore.syncing')} />}>
        <Loader2 className="animate-spin" />
        <span className="tabular-nums">{percent}%</span>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-72 p-3">
        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-medium text-foreground">
              {initialSync ? t('ui.appStore.firstSyncTitle') : t('ui.appStore.syncing')}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {initialSync ? t('ui.appStore.firstSyncBody') : t('ui.appStore.updatingBody')}
            </p>
          </div>
          <SyncProgressBar progress={progress} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
