import { DialogPresence } from '@/shared/components/dialog-presence'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Loader2, PackagePlus, Settings2, Stone } from 'lucide-react'
import { useLocation } from 'wouter'
import { useAppIcon, useApps, useAppStoreSync, useAppStoreSyncIndicator } from '@/features/appstore/api/use-appstore'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useAppSettings } from '@/app/settings-store'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { PageShell, PageToolbar, PageContent, ToolbarSearch, EmptyState, FilterSelect } from '@/shared/components'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { AppDetailDialog } from '@/features/appstore/ui/app-detail-dialog'
import { TagFilterBar } from '@/features/appstore/ui/tag-filter-bar'
import { qk } from '@/shared/api/query-keys'
import type { AppListItem, AppstoreSyncProgress } from '@/types/app-bindings'
import { APP_PATHS } from '@/shared/lib/app-router'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useStoredPreference } from '@/shared/lib/use-stored-preference'
import { pickAppShortDesc, pickAppTags } from '@/features/appstore/model/app-locale'
import { cn } from '@/shared/lib/utils'

export default function AppStorePage({ environment }: { environment: Environment }) {
  const { t, i18n } = useTranslation()
  const [, navigate] = useLocation()
  const qc = useQueryClient()
  const { settings: appSettings } = useAppSettings()
  const sync = useAppStoreSync()
  const syncPercent = useAppStoreSyncIndicator(sync.isPending)
  const enabledSources = useMemo(
    () => appSettings.appstore.sources.filter((source) => source.enabled && source.repoUrl.trim()),
    [appSettings.appstore.sources]
  )
  const [selectedSourceId, setSelectedSourceId] = useStoredPreference('clover-appstore-source')
  const activeSourceId =
    enabledSources.find((source) => source.id === selectedSourceId)?.id ?? enabledSources[0]?.id ?? ''
  const { data: apps = [], isLoading, isFetching } = useApps(activeSourceId || null)
  const [switchingSource, setSwitchingSource] = useState(false)
  const [search, setSearch] = usePageSearch()
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set())
  const [selectedApp, setSelectedApp] = useState<Pick<AppListItem, 'source_id' | 'key'> | null>(null)
  const [dialogMode, setDialogMode] = useState<'readme' | 'install'>('readme')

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

  // 中英文是两套分类，切语言后旧的选中项在新分类里不存在，会把列表筛成空
  useEffect(() => {
    setSelectedTags(new Set())
  }, [language])

  const filtered = useMemo(() => {
    let result = apps
    if (search.trim()) {
      const q = search.toLowerCase()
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

  const handleSourceChange = async (sourceId: string) => {
    if (!sourceId || sourceId === activeSourceId) return
    setSwitchingSource(true)
    setSelectedSourceId(sourceId)
    await qc.invalidateQueries({ queryKey: qk.apps(sourceId) })
    setSwitchingSource(false)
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
                onValueChange={handleSourceChange}
                disabled={sync.isPending || switchingSource}
                options={enabledSources.map((source) => ({ value: source.id, label: source.name }))}
              />
            )}
            <ButtonGroup aria-label={t('ui.appStore.selectSource')}>
              {sync.isPending ? (
                <SyncProgressPopover progress={syncPercent} initialSync={isEmpty} />
              ) : (
                !isEmpty && (
                  <Button
                    variant="outline"
                    onClick={() => sync.mutate()}
                    disabled={switchingSource || enabledSources.length === 0}
                  >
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
                disabled={switchingSource}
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
      <PageContent loading={isLoading || (isFetching && isEmpty)}>
        {isEmpty ? (
          <EmptyState
            illustration="templates"
            title={t(sync.isPending ? 'ui.appStore.syncingTitle' : 'ui.appStore.notSyncedTitle')}
            description={t(sync.isPending ? 'ui.appStore.firstSyncHint' : 'ui.appStore.notSyncedBody')}
            action={
              sync.isPending ? (
                <SyncProgressBar progress={syncPercent} className="w-64 text-left" compact />
              ) : (
                <Button onClick={() => sync.mutate()} disabled={switchingSource || !enabledSources.length}>
                  {t('ui.appStore.syncNow')}
                </Button>
              )
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState illustration="search" title={t('ui.appStore.noMatch')} />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
            {filtered.map((app) => (
              <AppCard
                key={`${app.source_id}:${app.key}`}
                app={app}
                onClick={() => {
                  setSelectedApp(app)
                  setDialogMode('readme')
                }}
                onInstall={(e) => {
                  e.stopPropagation()
                  setSelectedApp(app)
                  setDialogMode('install')
                }}
              />
            ))}
          </div>
        )}
      </PageContent>
      <DialogPresence>
        {selectedApp && (
          <AppDetailDialog
            key={JSON.stringify([environment.id, selectedApp.source_id, selectedApp.key])}
            sourceId={selectedApp.source_id}
            appKey={selectedApp.key}
            environment={environment}
            mode={dialogMode}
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

function AppCard({
  app,
  onClick,
  onInstall,
}: {
  app: AppListItem
  onClick: () => void
  onInstall: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const { t, i18n } = useTranslation()
  const iconContainer = useRef<HTMLDivElement>(null)
  const [iconVisible, setIconVisible] = useState(false)
  useEffect(() => {
    const node = iconContainer.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIconVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        setIconVisible(true)
        observer.disconnect()
      },
      { rootMargin: '160px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const icon = useAppIcon(app.source_id, app.key, iconVisible)
  return (
    <div
      className="group cursor-pointer rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/30"
      onClick={onClick}
    >
      <div className="flex items-start gap-2.5">
        <div
          ref={iconContainer}
          className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted"
        >
          {icon.data ? (
            <img src={`data:image/png;base64,${icon.data}`} alt={app.name} className="size-full object-cover" />
          ) : (
            <Stone className="size-5 text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-medium text-foreground">{app.name}</h3>
            <button
              className="ml-auto shrink-0 rounded-md p-1 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-primary/10"
              title={t('ui.appStore.install')}
              onClick={onInstall}
            >
              <PackagePlus className="size-3.5 text-primary" />
            </button>
          </div>
          <p className="mt-0.5 line-clamp-1 text-[11px] leading-relaxed text-muted-foreground">
            {pickAppShortDesc(app, i18n.language) || t('ui.appStore.noDescription')}
          </p>
        </div>
      </div>
    </div>
  )
}
