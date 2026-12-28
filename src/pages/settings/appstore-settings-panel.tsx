import { MISSING_VALUE } from '@/shared/lib/format'
import { LoadingState } from '@/shared/components/loading-state'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch, HardDrive, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsHeading,
  SettingsResetCard,
} from '@/pages/settings/settings-panel-shell'
import { toast } from '@/shared/components/toast'
import type { AppstoreSettings, AppstoreSource } from '@/types/app-bindings'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { ConfirmDialog, MonoInput } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import {
  useAppStoreCacheInfo,
  useAppStoreSettings,
  useClearAppStoreCache,
  useUpdateAppStoreSettings,
} from '@/features/appstore/api/use-appstore'

export function AppStoreSettingsPanel() {
  const { t } = useTranslation()
  const query = useAppStoreSettings()
  const { data: cacheInfo, isLoading: loading } = useAppStoreCacheInfo()
  const update = useUpdateAppStoreSettings()
  const clear = useClearAppStoreCache()
  const [editing, setEditing] = useState<AppstoreSource>()
  const [removing, setRemoving] = useState<AppstoreSource | null>(null)
  const sources = query.data?.sources ?? []
  const saving = update.isPending

  function persist(
    next: AppstoreSettings | null,
    message = t('ui.settings.appstore.toast.saved'),
    afterSave?: () => void
  ) {
    update.mutate(next, {
      onSuccess: () => {
        afterSave?.()
        toast.success(message)
      },
    })
  }

  function toggle(source: AppstoreSource, enabled: boolean) {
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
    if (!editing || !editing.name.trim() || !editing.repo_url.trim()) return
    const source = { ...editing, name: editing.name.trim(), repo_url: editing.repo_url.trim() }
    const next = sources.some((item) => item.id === source.id)
      ? sources.map((item) => (item.id === source.id ? source : item))
      : [...sources, source]
    persist({ sources: next }, undefined, () => setEditing(undefined))
  }

  if (!query.data) {
    if (query.error) return <QueryErrorAlert compact error={query.error} onRetry={() => void query.refetch()} />
    return <LoadingState />
  }

  const editor = editing && (
    <form
      className="motion-enter space-y-3 bg-muted/25 px-4 py-3"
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
            placeholder={t('ui.placeholders.templateSource')}
            value={editing.name}
            disabled={saving}
            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
          />
        </label>
        <label className="grid min-w-0 gap-1.5 text-xs font-medium">
          {t('ui.gitops.url')}
          <MonoInput
            required
            value={editing.repo_url}
            disabled={saving}
            placeholder="https://github.com/owner/repo.git"
            onChange={(e) => setEditing({ ...editing, repo_url: e.target.value })}
          />
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={saving} onClick={() => setEditing(undefined)}>
          {t('ui.common.cancel')}
        </Button>
        <Button type="submit" disabled={saving || !editing.name.trim() || !editing.repo_url.trim()}>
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
              variant="outline"
              disabled={saving || !!editing}
              onClick={() => setEditing({ id: crypto.randomUUID(), name: '', repo_url: '', enabled: true })}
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
                <p
                  className="mt-1 truncate font-mono text-xs text-muted-foreground select-text"
                  title={source.repo_url}
                >
                  {source.repo_url}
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
                  size="icon"
                  variant="ghost"
                  title={t('ui.common.edit')}
                  aria-label={t('ui.common.edit') + ' · ' + source.name}
                  onClick={() => setEditing(source)}
                  disabled={saving || !!editing}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="hover:text-destructive"
                  title={t('ui.settings.appstore.sources.delete')}
                  aria-label={t('ui.settings.appstore.sources.delete') + ' · ' + source.name}
                  onClick={() => setRemoving(source)}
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
          icon={HardDrive}
          title={
            <span className="flex items-center gap-2">
              {t('ui.settings.appstore.cache.sizeTitle')}
              {loading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums">
                  {cacheInfo?.size ?? MISSING_VALUE}
                </span>
              )}
            </span>
          }
          description={
            cacheInfo?.cache_dir ? (
              <code title={t('ui.settings.appstore.cache.dirTitle')} className="break-all select-text">
                {cacheInfo.cache_dir}
              </code>
            ) : (
              MISSING_VALUE
            )
          }
          action={
            <Button
              variant="outline"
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
        onReset={() => persist(null, t('ui.settings.appstore.toast.reset'))}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={t('ui.settings.appstore.sources.delete')}
        description={removing ? t('ui.settings.appstore.sources.deleteDesc', { name: removing.name }) : ''}
        destructive
        confirmText={t('ui.common.delete')}
        onConfirm={() => {
          if (!removing) return
          const id = removing.id
          setRemoving(null)
          remove(id)
        }}
      />
    </>
  )
}
