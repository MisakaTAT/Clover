import { LoadingState } from '@/shared/components/loading-state'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch, HardDrive, Loader2, Network, Pencil, Plus, Trash2 } from 'lucide-react'
import { DEFAULT_SETTINGS, useAppSettings } from '@/app/settings-store'
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsHeading,
  SettingsResetCard,
} from '@/pages/settings/settings-panel-shell'
import { toast } from '@/shared/components/toast'
import {
  fromCommandAppstoreSettings,
  toCommandAppstoreSettings,
  type LocalAppstoreSettings,
  type LocalAppstoreSource,
} from '@/shared/lib/appstore-settings'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import {
  useAppStoreCacheInfo,
  useAppStoreSettings,
  useClearAppStoreCache,
  useUpdateAppStoreSettings,
} from '@/features/appstore/api/use-appstore'
import { useSavedDraft } from '@/shared/hooks/use-saved-draft'

export function AppStoreSettingsPanel() {
  const { t } = useTranslation()
  const { settings, updateAppStoreSettings } = useAppSettings()
  const query = useAppStoreSettings()
  const { data: cacheInfo, isLoading: loading } = useAppStoreCacheInfo()
  // 保存期间用户可能已离开设置页，应用模板仍需收到已保存的源。
  const update = useUpdateAppStoreSettings((result) => updateAppStoreSettings(fromCommandAppstoreSettings(result)))
  const clear = useClearAppStoreCache()
  const [editing, setEditing] = useState<LocalAppstoreSource>()
  const saved = useMemo(
    () => (query.data ? fromCommandAppstoreSettings(query.data) : settings.appstore),
    [query.data, settings.appstore]
  )
  const proxy = useSavedDraft(saved.proxyUrl)
  const { sources, proxyEnabled } = saved
  const saving = update.isPending
  useEffect(() => {
    if (!saving && query.data && JSON.stringify(saved) !== JSON.stringify(settings.appstore))
      updateAppStoreSettings(saved)
  }, [query.data, saved, saving, settings.appstore, updateAppStoreSettings])

  function persist(
    patch: Partial<LocalAppstoreSettings>,
    message = t('ui.settings.appstore.toast.saved'),
    afterSave?: () => void
  ) {
    update.mutate(toCommandAppstoreSettings({ ...saved, ...patch }), {
      onSuccess: () => {
        afterSave?.()
        toast.success(message)
      },
    })
  }

  function toggle(source: LocalAppstoreSource, enabled: boolean) {
    if (!enabled && !sources.some((item) => item.id !== source.id && item.enabled)) {
      toast.error(t('ui.settings.appstore.toast.keepOneEnabled'))
      return
    }
    persist(
      { sources: sources.map((item) => (item.id === source.id ? { ...item, enabled } : item)) },
      t(enabled ? 'ui.settings.appstore.toast.sourceEnabled' : 'ui.settings.appstore.toast.sourceDisabled')
    )
  }

  function remove(id: string) {
    const remaining = sources.filter((source) => source.id !== id)
    if (!remaining.length) return
    if (!remaining.some((source) => source.enabled)) remaining[0] = { ...remaining[0], enabled: true }
    persist({ sources: remaining }, t('ui.settings.appstore.toast.sourceRemoved'))
  }

  function saveSource() {
    if (!editing || !editing.name.trim() || !editing.repoUrl.trim()) return
    const source = { ...editing, name: editing.name.trim(), repoUrl: editing.repoUrl.trim() }
    const next = sources.some((item) => item.id === source.id)
      ? sources.map((item) => (item.id === source.id ? source : item))
      : [...sources, source]
    persist({ sources: next }, undefined, () => setEditing(undefined))
  }

  if (!query.data) {
    if (query.error)
      return (
        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
          {getErrorMessage(query.error)}
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            {t('ui.common.retry')}
          </Button>
        </div>
      )
    return <LoadingState />
  }

  const editor = editing && (
    <form
      className="space-y-3 bg-muted/25 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault()
        saveSource()
      }}
    >
      <div className="grid gap-3 @lg:grid-cols-[1fr_2fr]">
        <label className="grid min-w-0 gap-1.5 text-xs font-medium">
          {t('ui.settings.appstore.sources.namePlaceholder')}
          <Input
            autoFocus
            required
            value={editing.name}
            disabled={saving}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
        </label>
        <label className="grid min-w-0 gap-1.5 text-xs font-medium">
          {t('ui.gitops.url')}
          <Input
            required
            value={editing.repoUrl}
            spellCheck={false}
            disabled={saving}
            placeholder={DEFAULT_SETTINGS.appstore.sources[0].repoUrl}
            onChange={(e) => setEditing({ ...editing, repoUrl: e.target.value })}
          />
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setEditing(undefined)}>
          {t('ui.common.cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={saving || !editing.name.trim() || !editing.repoUrl.trim()}>
          {t('ui.common.save')}
        </Button>
      </div>
    </form>
  )

  return (
    <>
      <SettingsGroup>
        <SettingsHeading
          icon={GitBranch}
          title={t('ui.settings.appstore.sources.title')}
          description={t('ui.settings.appstore.sources.description')}
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={saving || !!editing}
              onClick={() => setEditing({ id: crypto.randomUUID(), name: '', repoUrl: '', enabled: true })}
            >
              <Plus />
              {t('ui.settings.appstore.sources.add')}
            </Button>
          }
        />
        {sources.map((source) =>
          editing?.id === source.id ? (
            <div key={source.id}>{editor}</div>
          ) : (
            <div key={source.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-sm font-medium" title={source.name}>
                  {source.name}
                </h3>
                <p className="mt-1 truncate font-mono text-xs text-muted-foreground select-text" title={source.repoUrl}>
                  {source.repoUrl}
                </p>
              </div>
              <Switch
                aria-label={source.name + ' · ' + t('ui.common.enabled')}
                checked={source.enabled}
                onCheckedChange={(enabled) => toggle(source, enabled)}
                disabled={saving || !!editing}
              />
              <div className="flex items-center gap-0.5 border-l pl-2 text-muted-foreground">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title={t('ui.common.edit')}
                  aria-label={t('ui.common.edit') + ' · ' + source.name}
                  onClick={() => setEditing(source)}
                  disabled={saving || !!editing}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="hover:text-destructive"
                  title={t('ui.settings.appstore.sources.delete')}
                  aria-label={t('ui.settings.appstore.sources.delete') + ' · ' + source.name}
                  onClick={() => remove(source.id)}
                  disabled={saving || !!editing || sources.length <= 1}
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
          )
        )}
        {editing && !sources.some((source) => source.id === editing.id) && editor}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          icon={Network}
          title={t('ui.settings.appstore.proxy.enableTitle')}
          description={t('ui.settings.appstore.proxy.enableDesc')}
          action={
            <Switch
              aria-label={t('ui.settings.appstore.proxy.enableTitle')}
              checked={proxyEnabled}
              disabled={saving}
              onCheckedChange={(enabled) => persist({ proxyEnabled: enabled }, undefined, proxy.resetDraft)}
            />
          }
        />
        {proxyEnabled && (
          <form
            className="flex flex-wrap items-end gap-2 px-4 py-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (proxy.isDirty && proxy.draft.trim())
                persist({ proxyUrl: proxy.draft.trim() }, undefined, () => proxy.setDraft(proxy.draft.trim()))
            }}
          >
            <label className="grid min-w-0 flex-1 basis-48 gap-1.5 text-xs text-muted-foreground">
              {t('ui.settings.appstore.proxy.urlTitle')}
              <Input
                value={proxy.draft}
                disabled={saving}
                placeholder={DEFAULT_SETTINGS.appstore.proxyUrl}
                title={t('ui.settings.appstore.proxy.urlDesc')}
                onChange={(event) => proxy.setDraft(event.target.value)}
              />
            </label>
            <Button type="submit" variant="outline" disabled={saving || !proxy.isDirty || !proxy.draft.trim()}>
              {t('ui.common.save')}
            </Button>
          </form>
        )}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsActionRow
          icon={HardDrive}
          title={
            <span className="flex items-center gap-2">
              {t('ui.settings.appstore.cache.sizeTitle')}
              {loading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{cacheInfo?.size ?? '—'}</span>
              )}
            </span>
          }
          description={
            <code title={t('ui.settings.appstore.cache.dirTitle')} className="break-all select-text">
              {cacheInfo?.cache_dir ?? '—'}
            </code>
          }
          action={
            <Button
              variant="outline"
              size="sm"
              title={t('ui.settings.appstore.cache.clearDesc')}
              disabled={clear.isPending}
              onClick={() =>
                clear.mutate(undefined, {
                  onSuccess: () => toast.success(t('ui.settings.appstore.toast.cacheCleared')),
                })
              }
            >
              {clear.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />}
              {t(clear.isPending ? 'ui.settings.appstore.cache.clearing' : 'ui.settings.appstore.cache.clear')}
            </Button>
          }
        />
      </SettingsGroup>
      <SettingsResetCard
        disabled={saving || !!editing}
        description={t('ui.settings.appstore.resetDesc')}
        onReset={() =>
          persist(DEFAULT_SETTINGS.appstore, t('ui.settings.appstore.toast.reset'), () => proxy.resetDraft())
        }
      />
    </>
  )
}
