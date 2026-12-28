import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { Switch } from '@/shared/ui/switch'
import {
  credentialRules,
  sshConfigToFormValues,
  type Environment,
  type EnvironmentFormValues,
} from '@/features/environments/model/environment-schema'
import { LocalSockets } from '@/features/environments/ui/local-sockets'
import { SshConfigPicker } from '@/features/environments/ui/ssh-config-picker'
import {
  authMethods,
  proxyModes,
  type EnvironmentFieldSetter,
  type EnvironmentGroup,
} from '@/features/environments/ui/environment-form-config'
import { EnvironmentFormField, EnvironmentGroupPanel } from '@/features/environments/ui/environment-form-field'

type CredentialRules = ReturnType<typeof credentialRules>

interface BaseSectionProps {
  id: string
  form: UseFormReturn<EnvironmentFormValues>
  values: EnvironmentFormValues
  activeGroup: EnvironmentGroup
  busy: boolean
  rules: CredentialRules
  onSetField: EnvironmentFieldSetter
}

export function ConnectionSection({
  id,
  form,
  values,
  activeGroup,
  busy,
  rules,
  environment,
  importing,
  initialImport,
  onImportingChange,
  onSelectGroup,
  onSetField,
  onBrowseKeyPath,
}: BaseSectionProps & {
  environment?: Environment
  importing: boolean
  initialImport: boolean
  onImportingChange: (open: boolean) => void
  onSelectGroup: (group: EnvironmentGroup) => void
  onBrowseKeyPath: () => void
}) {
  const { t } = useTranslation()
  const previous = environment?.connection
  const { kind, auth_type: auth, tls_verify: verify } = values
  const plainTcp = values.endpoint.trim().startsWith('tcp://')
  const fieldProps = { id, form, initialImport, onSetField, onBrowseKeyPath }

  return (
    <EnvironmentGroupPanel id={id} group="connection" active={activeGroup}>
      <EnvironmentFormField
        {...fieldProps}
        name="name"
        label={t('ui.environmentDialog.name')}
        placeholder={t('ui.environmentDialog.namePlaceholder')}
        action={
          !environment &&
          kind === 'ssh' && (
            <SshConfigPicker
              open={importing}
              onOpenChange={onImportingChange}
              onSelect={(host) => {
                const { group_name, tags } = form.getValues()
                form.reset({ ...sshConfigToFormValues(host), group_name, tags })
                onSelectGroup('connection')
                onImportingChange(false)
              }}
            />
          )
        }
      />
      {kind === 'local' && (
        <div className="motion-enter space-y-3">
          <EnvironmentFormField
            {...fieldProps}
            name="socket_path"
            label={t('ui.env.socket')}
            placeholder={
              previous?.kind === 'local' && previous.socket_path === null
                ? t('ui.env.autoSocket')
                : '/var/run/docker.sock'
            }
          />
          {!environment && (
            <LocalSockets
              value={values.socket_path.trim()}
              onSelect={(path) => {
                onSetField('socket_path', path)
                if (!form.getValues('name').trim()) onSetField('name', t('ui.env.localDocker'))
              }}
            />
          )}
        </div>
      )}
      {kind === 'ssh' && (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3 sm:grid-cols-[minmax(0,1.6fr)_5.5rem_minmax(0,1fr)]">
            <EnvironmentFormField
              {...fieldProps}
              name="host"
              label={t('ui.environmentDialog.host')}
              placeholder="docker.example.com"
            />
            <EnvironmentFormField {...fieldProps} name="port" label={t('ui.environmentDialog.port')} placeholder="22" />
            <div className="max-sm:col-span-2">
              <EnvironmentFormField
                {...fieldProps}
                name="username"
                label={t('ui.environmentDialog.username')}
                placeholder="root"
              />
            </div>
          </div>
          <div className="space-y-3 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold">{t('ui.environmentDialog.authType')}</span>
              <SegmentedControl
                aria-label={t('ui.environmentDialog.authType')}
                options={authMethods.map(([value, label]) => ({ value, label: t(label) }))}
                disabled={busy}
                value={auth}
                onValueChange={(value) => {
                  onSetField('auth_type', value)
                  form.clearErrors(['password', 'key_path', 'passphrase', 'sudo_password'])
                }}
              />
            </div>
            {auth === 'password' && (
              <EnvironmentFormField
                {...fieldProps}
                name="password"
                label={t('ui.environmentDialog.password')}
                placeholder={rules.keepPassword ? t('ui.settings.network.keep') : t('ui.env.loginHint')}
              />
            )}
            {auth === 'key_file' && (
              <div className="motion-enter grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <EnvironmentFormField
                  {...fieldProps}
                  name="key_path"
                  label={t('ui.environmentDialog.keyPath')}
                  placeholder="~/.ssh/id_ed25519"
                />
                <EnvironmentFormField
                  {...fieldProps}
                  name="passphrase"
                  label={t(rules.requirePassphrase ? 'ui.env.passphraseRequired' : 'ui.env.passphrase')}
                  placeholder={
                    rules.keepPassphrase
                      ? t('ui.env.keepPassphrase')
                      : t(rules.requirePassphrase ? 'ui.env.enterPassphrase' : 'ui.env.passphraseHint')
                  }
                />
              </div>
            )}
            {auth === 'agent' && <p className="text-xs text-muted-foreground">{t('ui.environmentDialog.agentDesc')}</p>}
          </div>
        </>
      )}
      {kind === 'tcp_tls' && (
        <div className="motion-enter space-y-4">
          <EnvironmentFormField
            {...fieldProps}
            name="endpoint"
            label={t('ui.env.endpoint')}
            placeholder="https://docker.example.com:2376"
          />
          <div className="space-y-2 border-t pt-4">
            <label className="flex min-h-6 items-center justify-between gap-3 text-sm font-semibold">
              {t('ui.env.verify')}
              <Switch
                checked={!plainTcp && verify}
                onCheckedChange={(value) => onSetField('tls_verify', value)}
                disabled={busy || plainTcp}
              />
            </label>
            {(plainTcp || !verify) && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {plainTcp ? t('ui.env.plainTcp') : t('ui.env.noVerify')}
              </p>
            )}
          </div>
        </div>
      )}
    </EnvironmentGroupPanel>
  )
}

export function SshDockerSection({ id, form, values, activeGroup, busy, rules, onSetField }: BaseSectionProps) {
  const { t } = useTranslation()
  const sudo = values.elevation_mode === 'sudo'
  const auth = values.auth_type
  const reuse = auth === 'password' && values.reuse_ssh_password
  const fieldProps = { id, form, onSetField }

  return (
    <EnvironmentGroupPanel id={id} group="docker" active={activeGroup}>
      <div className="space-y-3">
        <label className="flex min-h-6 items-center justify-between gap-3 text-sm font-semibold">
          {t('ui.env.elevation')}
          <Switch
            disabled={busy}
            checked={sudo}
            onCheckedChange={(enabled) => {
              onSetField('elevation_mode', enabled ? 'sudo' : 'none')
              form.clearErrors('sudo_password')
            }}
          />
        </label>
        {sudo && (
          <div className="motion-enter space-y-3 pl-3 sm:pl-4">
            {auth === 'password' && (
              <label className="flex min-h-6 items-center justify-between gap-3 text-xs text-muted-foreground">
                {t('ui.env.reuseLoginPassword')}
                <Switch
                  size="sm"
                  disabled={busy}
                  checked={reuse}
                  onCheckedChange={(checked) => {
                    onSetField('reuse_ssh_password', checked)
                    form.clearErrors('sudo_password')
                  }}
                />
              </label>
            )}
            {!reuse && (
              <EnvironmentFormField
                {...fieldProps}
                name="sudo_password"
                label={t(rules.requireSudo || rules.keepSudo ? 'ui.sudo.label' : 'ui.env.sudoOptional')}
                placeholder={
                  rules.keepSudo
                    ? t('ui.settings.network.keep')
                    : t(rules.requireSudo ? 'ui.env.enterSudo' : 'ui.env.sudoHint')
                }
              />
            )}
          </div>
        )}
      </div>
      <div className="border-t pt-4">
        <EnvironmentFormField
          {...fieldProps}
          name="docker_host_override"
          label={t('ui.env.override')}
          placeholder="unix:///var/run/docker.sock"
        />
      </div>
    </EnvironmentGroupPanel>
  )
}

export function SshNetworkSection({
  id,
  form,
  values,
  activeGroup,
  busy,
  rules,
  onSetField,
  onTargetChange,
}: BaseSectionProps & { onTargetChange: () => void }) {
  const { t } = useTranslation()
  const jumpEnabled = values.proxy_jump !== null
  const fieldProps = { id, form, onSetField }

  return (
    <EnvironmentGroupPanel id={id} group="network" active={activeGroup}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold">{t('ui.env.networkProxy')}</span>
          <SegmentedControl
            aria-label={t('ui.env.networkProxy')}
            value={values.proxy_mode}
            options={proxyModes.map(([value, label]) => ({ value, label: t(label) }))}
            disabled={busy}
            onValueChange={(mode) => {
              onSetField('proxy_mode', mode)
              onSetField('proxy_password', '')
              form.clearErrors(['proxy_url', 'proxy_username'])
            }}
          />
        </div>
        {values.proxy_mode === 'manual' && (
          <div className="motion-enter grid gap-3 pl-3 sm:grid-cols-2 sm:pl-4">
            <div className="sm:col-span-2">
              <EnvironmentFormField
                {...fieldProps}
                name="proxy_url"
                label={t('ui.settings.network.url')}
                placeholder="http://127.0.0.1:7890"
              />
            </div>
            <EnvironmentFormField
              {...fieldProps}
              name="proxy_username"
              label={t('ui.settings.network.username')}
              placeholder={t('ui.settings.network.optional')}
            />
            <EnvironmentFormField
              {...fieldProps}
              name="proxy_password"
              label={t('ui.settings.network.password')}
              placeholder={rules.keepProxy ? t('ui.settings.network.keep') : t('ui.env.proxyPassword')}
            />
          </div>
        )}
      </div>
      <div className="space-y-3 border-t pt-4">
        <label className="flex min-h-6 items-center justify-between gap-3 text-sm font-semibold">
          {t('ui.env.useJump')}
          <Switch
            disabled={busy}
            checked={jumpEnabled}
            onCheckedChange={(enabled) => {
              onSetField('proxy_jump', enabled ? '' : null)
              onTargetChange()
            }}
          />
        </label>
        {jumpEnabled && (
          <div className="motion-enter pl-3 sm:pl-4">
            <EnvironmentFormField
              {...fieldProps}
              name="proxy_jump"
              label={t('ui.env.proxy')}
              placeholder={t('ui.env.jumpExample')}
            />
          </div>
        )}
      </div>
    </EnvironmentGroupPanel>
  )
}

export function CertificatesSection({
  id,
  form,
  values,
  activeGroup,
  rules,
  onSetField,
}: Omit<BaseSectionProps, 'busy'>) {
  const { t } = useTranslation()
  const fieldProps = { id, form, onSetField }

  return (
    <EnvironmentGroupPanel id={id} group="certificates" active={activeGroup}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <EnvironmentFormField
            {...fieldProps}
            name="ca_cert_pem"
            label={t('ui.env.ca')}
            placeholder="-----BEGIN CERTIFICATE-----"
          />
        </div>
        <EnvironmentFormField
          {...fieldProps}
          name="client_cert_pem"
          label={t('ui.env.cert')}
          placeholder="-----BEGIN CERTIFICATE-----"
        />
        <EnvironmentFormField
          {...fieldProps}
          name="client_key_pem"
          label={t(values.client_cert_pem.trim() && !rules.keepClientKey ? 'ui.env.keyRequired' : 'ui.env.key')}
          placeholder={rules.keepClientKey ? t('ui.env.keep') : '-----BEGIN PRIVATE KEY-----'}
        />
      </div>
    </EnvironmentGroupPanel>
  )
}

export function OrganizationSection({
  id,
  form,
  activeGroup,
  onSetField,
}: Pick<BaseSectionProps, 'id' | 'form' | 'activeGroup' | 'onSetField'>) {
  const { t } = useTranslation()
  const fieldProps = { id, form, onSetField }

  return (
    <EnvironmentGroupPanel id={id} group="organization" active={activeGroup}>
      <div className="grid gap-3 sm:grid-cols-2">
        <EnvironmentFormField
          {...fieldProps}
          name="group_name"
          label={t('ui.env.group')}
          placeholder={t('ui.env.groupExample')}
        />
        <EnvironmentFormField
          {...fieldProps}
          name="tags"
          label={t('ui.env.tags')}
          placeholder={t('ui.env.tagsExample')}
        />
      </div>
    </EnvironmentGroupPanel>
  )
}
