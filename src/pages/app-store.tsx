import { TemplateProgress } from '@/features/tasks/ui/template-progress'
import { useTask } from '@/features/tasks/model/tasks'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useStacks } from '@/features/stacks/api/use-stacks'
import { AppGrid } from '@/features/appstore/ui/app-grid'
import { getErrorMessage } from '@/shared/lib/errors'
import { usePageParams } from '@/shared/hooks/use-page-params'
import { linkedDetailPath } from '@/shared/lib/workspace-nav'
import { RefreshCw, Loader2, Settings2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { useApps, useAppStoreSettings, useAppStoreSync } from '@/features/appstore/api/use-appstore'
import type { Environment } from '@/features/environments/model/environment-schema'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { PageShell, PageToolbar, PageContent, ToolbarSearch, EmptyState, FilterSelect } from '@/shared/components'
import { AppDetailDialog } from '@/features/appstore/ui/app-detail-dialog'
import { TagFilterBar } from '@/features/appstore/ui/tag-filter-bar'
import type { AppListItem } from '@/types/app-bindings'
import { settingsPath } from '@/shared/lib/settings-sections'
import { usePageSearch } from '@/shared/hooks/use-page-search'
import { useStoredPreference } from '@/shared/lib/use-stored-preference'
import { pickAppShortDesc, pickAppTags } from '@/features/appstore/model/app-locale'

const emptyApps: AppListItem[] = []

export default function AppStorePage({ environment }: { environment: Environment }) {
  const { t, i18n } = useTranslation()
  const [location, navigate] = useLocation()
  const params = usePageParams()
  const settings = useAppStoreSettings()
  const { syncing, progress, start } = useAppStoreSync()
  const enabledSources = settings.data?.sources.filter((source) => source.enabled) ?? []
  const [selectedSourceId, setSelectedSourceId] = useStoredPreference('clover-appstore-source')
  const activeSourceId =
    enabledSources.find((source) => source.id === selectedSourceId)?.id ?? enabledSources[0]?.id ?? ''
  const current = progress?.find((source) => source.source_id === activeSourceId)
  const list = useApps(activeSourceId || null)
  const apps = list.data ?? emptyApps
  const isLoading = settings.isLoading || list.isLoading
  const error = settings.error ?? list.error
  const { isFetching, refetch } = settings.error ? settings : list
  const installing = useTask('stack', environment.id)?.deployment.template
  const canInstall = environment.capabilities.host_shell
  const stacks = useStacks(environment.id, canInstall && !!apps.length)
  const [search, setSearch] = usePageSearch()
  const [requestedTags, setSelectedTags] = useState(() => new Set(params.getAll('tag')))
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
  const selectedTags = useMemo(() => {
    const available = new Set(allTags.map(([tag]) => tag))
    return new Set([...requestedTags].filter((tag) => available.has(tag)))
  }, [allTags, requestedTags])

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
                label={t('ui.appstore.selectSource')}
                placeholder={t('ui.appstore.selectSource')}
                value={activeSourceId}
                onValueChange={(id) => {
                  setSelectedTags(new Set())
                  setSelectedSourceId(id)
                }}
                disabled={syncing}
                options={enabledSources.map((source) => ({ value: source.id, label: source.name }))}
              />
            )}
            <ButtonGroup aria-label={t('ui.appstore.selectSource')}>
              {!isEmpty &&
                (syncing ? (
                  <Button variant="outline" disabled aria-label={t('ui.appstore.syncing')}>
                    <Loader2 className="animate-spin" />
                    {current?.percent != null && <span className="tabular-nums">{current.percent}%</span>}
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => start()} disabled={enabledSources.length === 0}>
                    <RefreshCw />
                    {t('ui.appstore.sync')}
                  </Button>
                ))}
              <Button
                size="icon"
                variant="outline"
                onClick={() => navigate(settingsPath('appstore'))}
                aria-label={t('ui.appstore.openSettings')}
                title={t('ui.appstore.openSettings')}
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
            title={t('ui.appstore.loadFailed')}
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
            title={t('ui.appstore.selectSource')}
            action={<Button onClick={() => navigate(settingsPath('appstore'))}>{t('ui.appstore.openSettings')}</Button>}
          />
        ) : isEmpty ? (
          <EmptyState
            illustration="templates"
            title={t(syncing ? 'ui.appstore.syncingTitle' : 'ui.appstore.notSyncedTitle')}
            description={t(syncing ? 'ui.appstore.firstSyncHint' : 'ui.appstore.notSyncedBody')}
            action={
              syncing ? (
                <div className="w-64">
                  {progress?.length ? <TemplateProgress sources={progress} /> : t('ui.appstore.waitingRemote')}
                </div>
              ) : (
                <Button onClick={() => start()} disabled={!enabledSources.length}>
                  {t('ui.appstore.syncNow')}
                </Button>
              )
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            illustration="search"
            title={t('ui.appstore.noMatch')}
            onClearFilters={() => {
              setSearch('')
              setSelectedTags(new Set())
              navigate(location, { replace: true })
            }}
          />
        ) : (
          <AppGrid
            key={activeSourceId}
            apps={filtered}
            installing={installing?.source === activeSourceId ? installing.key : undefined}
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
