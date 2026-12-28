import { Fragment, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Bell, Download, GitBranch, Globe, Loader2, Zap, type LucideIcon } from 'lucide-react'
import { RegistryIcon, TemplateIcon } from '@/shared/lib/resource-icons'
import { useNetworkSettings } from '@/features/network-settings/api/use-network-settings'
import { SettingsActionRow, SettingsGroup, SettingsResetCard } from '@/pages/settings/settings-panel-shell'
import { LoadingState, MonoInput } from '@/shared/components'
import { toast } from '@/shared/components/toast'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { PasswordInput } from '@/shared/components/password-input'
import type { NetworkSettings, ProxyScope } from '@/types/app-bindings'

const defaultModule = { mode: 'inherit', url: '', username: null, has_password: false } as const
const defaultNetworkSettings: NetworkSettings = {
  ...defaultModule,
  mode: 'system',
  no_proxy: 'localhost, 127.0.0.1, ::1, .local',
  registries: defaultModule,
  appstore: defaultModule,
  app_update: defaultModule,
  gitops: defaultModule,
  notifications: { ...defaultModule, mode: 'direct' },
}

export function NetworkSettingsPanel() {
  const { t } = useTranslation()
  const { query, update, test } = useNetworkSettings()
  const [draftRevision, setDraftRevision] = useState(0)
  const saved = query.data
  if (!saved) {
    if (query.isError) return <QueryErrorAlert compact error={query.error} onRetry={() => void query.refetch()} />
    return <LoadingState />
  }
  const modules = [
    {
      scope: 'registries',
      icon: RegistryIcon,
      title: t('ui.settings.network.registries'),
      description: t('ui.settings.network.registriesDesc'),
    },
    {
      scope: 'appstore',
      icon: TemplateIcon,
      title: t('ui.settings.nav.appstore'),
      description: t('ui.settings.network.appstoreDesc'),
    },
    {
      scope: 'app_update',
      icon: Download,
      title: t('ui.settings.network.appUpdate'),
      description: t('ui.settings.network.appUpdateDesc'),
    },
    {
      scope: 'gitops',
      icon: GitBranch,
      title: t('ui.settings.network.gitops'),
      description: t('ui.settings.network.gitopsDesc'),
    },
    {
      scope: 'notifications',
      icon: Bell,
      title: t('ui.settings.network.notifications'),
      description: t('ui.settings.network.notificationsDesc'),
    },
  ] as const
  const actions = { saved, update, test }
  function restoreDefaults() {
    update.mutate(
      { settings: defaultNetworkSettings, passwords: {} },
      {
        onSuccess: () => {
          setDraftRevision((revision) => revision + 1)
          toast.success(t('ui.settings.network.toast.reset'))
        },
        onSettled: () => update.reset(),
      }
    )
  }
  return (
    <>
      <Fragment key={draftRevision}>
        <SettingsGroup>
          <ProxyRow {...actions} scope="global" icon={Globe} title={t('ui.settings.network.title')} />
          <p className="px-4 py-2.5 text-xs leading-5 text-muted-foreground">
            <Trans i18nKey="ui.settings.network.protocols" components={{ example: <code className="font-mono" /> }} />
          </p>
        </SettingsGroup>
        <SettingsGroup>
          {modules.map((module) => (
            <ProxyRow key={module.scope} {...actions} {...module} />
          ))}
        </SettingsGroup>
      </Fragment>
      <SettingsResetCard
        description={t('ui.settings.network.resetDesc')}
        disabled={update.isPending || test.isPending}
        onReset={restoreDefaults}
      />
    </>
  )
}

interface ProxyRowProps extends Pick<ReturnType<typeof useNetworkSettings>, 'update' | 'test'> {
  scope: ProxyScope
  saved: NetworkSettings
  icon: LucideIcon
  title: string
  description?: string
}

interface Draft {
  url: string
  username: string
  password: string
  no_proxy: string
}

function ProxyRow({ scope, saved, icon, title, description, update, test }: ProxyRowProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [visible, setVisible] = useState(false)
  const global = scope === 'global'
  const previous = global ? saved : saved[scope]
  const mode = draft ? 'manual' : previous.mode
  const current = draft ?? {
    url: previous.url,
    username: previous.username ?? '',
    password: '',
    no_proxy: saved.no_proxy,
  }
  const url = current.url.trim()
  const username = current.username.trim() || null
  const password = username ? current.password || null : null
  const canReuse = previous.has_password && previous.url === url && previous.username === username
  const valid = mode !== 'manual' || (!!url && (!username || canReuse || !!password))
  const busy = update.isPending || test.isPending
  const options = [
    {
      value: global ? 'system' : 'inherit',
      label: global ? t('ui.settings.network.system') : t('ui.settings.network.inherit'),
    },
    { value: 'direct', label: global ? t('ui.settings.network.off') : t('ui.settings.network.direct') },
    { value: 'manual', label: t('ui.settings.network.manual') },
  ] as const

  function reset() {
    setDraft(null)
    setVisible(false)
  }

  function save(next: NetworkSettings, secret: string | null = null) {
    update.mutate(
      { settings: next, passwords: secret ? { [scope]: secret } : {} },
      {
        onSuccess: () => {
          reset()
          toast.success(t('ui.settings.network.saved'))
        },
        onSettled: () => update.reset(),
      }
    )
  }

  function select(value: (typeof options)[number]['value']) {
    if (busy || value === mode) return
    if (value === 'manual') return setDraft(current)
    if (value === previous.mode) return reset()
    if (global) {
      save({ ...saved, mode: value === 'direct' ? 'direct' : 'system' })
    } else {
      save({ ...saved, [scope]: { ...previous, mode: value } })
    }
  }

  function saveManual() {
    if (!draft || !valid || busy) return
    const fields = { mode: 'manual', url, username } as const
    const next = global
      ? { ...saved, ...fields, no_proxy: draft.no_proxy.trim() }
      : { ...saved, [scope]: { ...previous, ...fields } }
    save(next, password)
  }

  function testConnection() {
    if (busy || !valid || mode === 'inherit') return
    test.mutate(
      { scope, mode, url, username, password },
      {
        onSuccess: () => toast.success(t('ui.settings.network.connected')),
        onSettled: () => test.reset(),
      }
    )
  }

  const testButton = (
    <Button type="button" variant="outline" disabled={busy || !valid} onClick={testConnection}>
      {test.isPending && test.variables.scope === scope ? <Loader2 className="animate-spin" /> : <Zap />}
      {t('ui.settings.network.test')}
    </Button>
  )
  if (global) {
    if (mode === 'system') description = t('ui.settings.network.systemDesc')
    else if (mode === 'direct') description = t('ui.settings.network.offDesc')
    else
      description =
        url && !url.includes('@') ? t('ui.settings.network.manualDesc', { url }) : t('ui.settings.network.manual')
  }
  const prefix = 'proxy-' + scope
  const urlError = draft && !url ? t('ui.validation.urlRequired') : undefined
  const passwordError =
    draft && username && !canReuse && !current.password
      ? previous.has_password
        ? t('ui.validation.proxyPasswordRequired')
        : t('ui.validation.password')
      : undefined
  return (
    <div data-scope={scope}>
      <SettingsActionRow
        title={title}
        icon={icon}
        description={<span className="break-words">{description}</span>}
        action={
          <>
            {global && testButton}
            <SegmentedControl
              aria-label={title}
              options={options}
              value={mode}
              onValueChange={select}
              disabled={busy}
            />
          </>
        }
      />
      {mode === 'manual' && (
        <form
          aria-label={title}
          className="grid items-start gap-3 px-4 pb-4 @md:grid-cols-2 @xl:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault()
            saveManual()
          }}
        >
          <label className="col-span-full grid min-w-0 gap-1.5 text-xs font-medium @xl:col-span-2">
            {t('ui.settings.network.url')}
            <MonoInput
              autoComplete="off"
              name={prefix + '-url'}
              value={current.url}
              placeholder="http://127.0.0.1:7890"
              disabled={busy}
              aria-invalid={!!urlError}
              aria-describedby={urlError ? prefix + '-url-error' : undefined}
              onChange={(event) => {
                setDraft({ ...current, url: event.target.value })
              }}
            />
            {urlError && (
              <p id={prefix + '-url-error'} role="alert" className="text-xs font-normal text-destructive">
                {urlError}
              </p>
            )}
          </label>
          <label className="grid min-w-0 gap-1.5 text-xs font-medium">
            {t('ui.settings.network.username')}
            <MonoInput
              autoComplete="off"
              disabled={busy}
              name={prefix + '-username'}
              placeholder={t('ui.settings.network.optional')}
              value={current.username}
              onChange={(event) => {
                setDraft({ ...current, username: event.target.value })
              }}
            />
          </label>
          <div className="grid min-w-0 gap-1.5 text-xs font-medium">
            <label htmlFor={prefix + '-password'}>{t('ui.settings.network.password')}</label>
            <PasswordInput
              id={prefix + '-password'}
              name={prefix + '-password'}
              disabled={busy || !username}
              value={current.password}
              visible={visible}
              onVisibleChange={setVisible}
              aria-invalid={!!passwordError}
              aria-describedby={passwordError ? prefix + '-password-error' : undefined}
              placeholder={canReuse ? t('ui.settings.network.keep') : t('ui.settings.network.optional')}
              onChange={(event) => setDraft({ ...current, password: event.target.value })}
            />
            {passwordError && (
              <p id={prefix + '-password-error'} role="alert" className="text-xs font-normal text-destructive">
                {passwordError}
              </p>
            )}
          </div>
          {global && (
            <label className="col-span-full grid min-w-0 gap-1.5 text-xs font-medium @xl:col-span-2">
              {t('ui.settings.network.bypass')}
              <MonoInput
                autoComplete="off"
                name={prefix + '-bypass'}
                value={current.no_proxy}
                disabled={busy}
                placeholder={t('ui.settings.network.bypassHint')}
                onChange={(event) => setDraft({ ...current, no_proxy: event.target.value })}
              />
            </label>
          )}
          <div className="col-span-full flex flex-wrap items-center justify-end gap-2 self-end @xl:col-span-2 @xl:col-end-5">
            {!global && testButton}
            {draft && (
              <Button type="button" variant="outline" disabled={busy} onClick={reset}>
                {t('ui.common.cancel')}
              </Button>
            )}
            <Button type="submit" disabled={busy || !draft || !valid}>
              {t('ui.common.save')}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
