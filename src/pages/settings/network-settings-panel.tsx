import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff, Globe, Loader2, Stone, Zap } from 'lucide-react'
import { RegistryIcon } from '@/shared/lib/resource-icons'
import { useNetworkSettings } from '@/features/network-settings/api/use-network-settings'
import { SettingsActionRow, SettingsGroup } from '@/pages/settings/settings-panel-shell'
import { FilterSelect, LoadingState } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { getErrorMessage } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { Switch } from '@/shared/ui/switch'
import { Input } from '@/shared/ui/input'
import type { NetworkSettings } from '@/types/app-bindings'

export function NetworkSettingsPanel() {
  const { t } = useTranslation()
  const { query, update, test } = useNetworkSettings()

  const [draft, setDraft] = useState<NetworkSettings | null>(null)
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  function resetDraft() {
    setDraft(null)
    setPassword('')
    setVisible(false)
  }
  const saved = query.data
  if (!saved) {
    if (query.isError)
      return (
        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
          {getErrorMessage(query.error)}
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t('ui.common.retry')}
          </Button>
        </div>
      )
    return <LoadingState />
  }
  const current = draft ?? saved
  const saving = update.isPending || test.isPending
  const auth = current.username !== null
  const canReuse = auth && saved.url === current.url.trim() && saved.username === current.username?.trim()
  const valid = !!current.url.trim() && (!auth || (!!current.username?.trim() && (canReuse || !!password)))
  function request(settings: NetworkSettings) {
    return {
      settings: {
        ...settings,
        url: settings.url.trim(),
        no_proxy: settings.no_proxy.trim(),
        username: settings.username?.trim() ?? null,
      },
      password: settings.mode === 'manual' && settings.username !== null ? password || null : null,
    }
  }
  function save(next: NetworkSettings) {
    update.mutate(request(next), {
      onSuccess: () => {
        resetDraft()
        toast.success(t('ui.settings.network.saved'))
      },
      onSettled: () => update.reset(),
    })
  }
  function testConnection() {
    test.mutate(request(current), {
      onSuccess: () => toast.success(t('ui.settings.network.connected')),
      onSettled: () => test.reset(),
    })
  }
  const direct = current.mode === 'direct'
  const modules = [
    {
      key: 'registries',
      icon: RegistryIcon,
      title: t('ui.settings.network.registries'),
      description: t('ui.settings.network.registriesDesc'),
    },
    {
      key: 'appstore',
      icon: Stone,
      title: t('ui.settings.network.appstore'),
      description: t('ui.settings.network.appstoreDesc'),
    },
  ] as const
  return (
    <>
      <SettingsGroup>
        <SettingsActionRow
          icon={Globe}
          title={t('ui.settings.network.title')}
          description={t('ui.settings.network.description')}
          action={
            <FilterSelect
              size="default"
              className="w-48 max-w-full"
              label={t('ui.settings.network.title')}
              value={current.mode}
              disabled={saving}
              onValueChange={(mode) => {
                if (mode === current.mode) return
                if (mode === 'manual') setDraft({ ...saved, mode })
                else if (mode === 'system' || mode === 'direct') {
                  if (mode === saved.mode) resetDraft()
                  else save({ ...saved, mode })
                }
              }}
              options={[
                { value: 'system', label: t('ui.settings.network.system') },
                { value: 'direct', label: t('ui.settings.network.direct') },
                { value: 'manual', label: t('ui.settings.network.manual') },
              ]}
            />
          }
        />
        {current.mode === 'manual' && (
          <form
            className="grid gap-3 px-4 py-3.5"
            onSubmit={(event) => {
              event.preventDefault()
              if (draft && valid && !saving) save(draft)
            }}
          >
            <label className="grid gap-1.5 text-xs font-medium">
              {t('ui.settings.network.url')}
              <Input
                autoComplete="off"
                spellCheck={false}
                name="proxy-url"
                value={current.url}
                placeholder="http://127.0.0.1:7890"
                disabled={saving}
                onChange={(event) => {
                  setPassword('')
                  setVisible(false)
                  setDraft({ ...current, url: event.target.value })
                }}
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm font-medium">
              {t('ui.settings.network.auth')}
              <Switch
                aria-label={t('ui.settings.network.auth')}
                checked={auth}
                disabled={saving}
                onCheckedChange={(enabled) => {
                  setPassword('')
                  setVisible(false)
                  setDraft({ ...current, username: enabled ? (saved.username ?? '') : null })
                }}
              />
            </label>
            {auth && (
              <div className="grid gap-3 @md:grid-cols-2">
                <label className="grid min-w-0 gap-1.5 text-xs font-medium">
                  {t('ui.settings.network.username')}
                  <Input
                    autoComplete="off"
                    spellCheck={false}
                    disabled={saving}
                    value={current.username ?? ''}
                    onChange={(event) => setDraft({ ...current, username: event.target.value })}
                  />
                </label>
                <div className="grid min-w-0 gap-1.5 text-xs font-medium">
                  <label htmlFor="proxy-password">{t('ui.settings.network.password')}</label>
                  <div className="relative">
                    <Input
                      id="proxy-password"
                      className="pr-9"
                      autoComplete="new-password"
                      spellCheck={false}
                      disabled={saving}
                      value={password}
                      type={visible ? 'text' : 'password'}
                      placeholder={canReuse ? t('ui.settings.network.keep') : undefined}
                      onChange={(event) => {
                        setDraft(current)
                        setPassword(event.target.value)
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="absolute top-1/2 right-1 -translate-y-1/2"
                      aria-label={t(visible ? 'ui.settings.network.hide' : 'ui.settings.network.show')}
                      onClick={() => setVisible(!visible)}
                    >
                      {visible ? <EyeOff /> : <Eye />}
                    </Button>
                  </div>
                </div>
              </div>
            )}
            <label className="grid gap-1.5 text-xs font-medium">
              {t('ui.settings.network.bypass')}
              <Input
                autoComplete="off"
                spellCheck={false}
                name="proxy-bypass"
                value={current.no_proxy}
                disabled={saving}
                placeholder={t('ui.settings.network.bypassHint')}
                onChange={(event) => setDraft({ ...current, no_proxy: event.target.value })}
              />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                className="mr-auto"
                variant="outline"
                onClick={testConnection}
                disabled={saving || !valid}
              >
                {test.isPending ? <Loader2 className="animate-spin" /> : <Zap />}
                {t('ui.settings.network.test')}
              </Button>
              {draft && (
                <Button type="button" variant="outline" disabled={saving} onClick={resetDraft}>
                  {t('ui.common.cancel')}
                </Button>
              )}
              <Button type="submit" disabled={saving || !draft || !valid}>
                {t('ui.common.save')}
              </Button>
            </div>
          </form>
        )}
      </SettingsGroup>
      <SettingsGroup>
        {modules.map(({ key, icon, title, description }) => (
          <SettingsActionRow
            key={key}
            icon={icon}
            title={title}
            description={description}
            action={
              <Switch
                aria-label={title}
                checked={!direct && current[key]}
                disabled={saving || direct}
                onCheckedChange={(enabled) => {
                  const next = { ...current, [key]: enabled }
                  if (draft) setDraft(next)
                  else save(next)
                }}
              />
            }
          />
        ))}
      </SettingsGroup>
    </>
  )
}
