import { DialogPresence } from '@/shared/components/dialog-presence'
import { useId, useState, type ComponentProps, type ReactNode } from 'react'
import { Collapsible } from '@base-ui/react/collapsible'
import { useForm, type FieldPathValue } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import {
  ChevronDown,
  Eye,
  EyeOff,
  FileInput,
  FolderOpen,
  Loader2,
  Monitor,
  Network,
  Server,
  Terminal,
  Zap,
} from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Switch } from '@/shared/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/tabs'
import { translateIssue } from '@/shared/lib/form-error-toast'
import { toastAppError } from '@/shared/lib/errors'
import { pickFile } from '@/shared/lib/file-dialogs'
import {
  useCreateEnvironment,
  useTestEnvironmentConnection,
  useUpdateEnvironment,
} from '@/features/environments/api/use-environments'
import {
  connectionFields,
  credentialRules,
  defaultEnvironmentFormValues,
  environmentFormSchema,
  environmentToFormValues,
  isSameEnvironmentTarget,
  sshConfigToFormValues,
  toEnvironmentConnection,
  toEnvironmentInput,
  type Environment,
  type EnvironmentFormValues,
} from '@/features/environments/model/environment-schema'
import { LocalSockets } from '@/features/environments/ui/local-sockets'
import { SshConfigImportDialog } from '@/features/environments/ui/ssh-config-import-dialog'

function SecretInput({ placeholder, ...props }: ComponentProps<typeof Input> & { placeholder: string }) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      <Input
        {...props}
        placeholder={placeholder}
        type={visible ? 'text' : 'password'}
        className="pr-9"
        autoComplete="new-password"
        spellCheck={false}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="absolute top-1/2 right-1 -translate-y-1/2"
        aria-controls={props.id}
        aria-label={t(visible ? 'ui.settings.network.hide' : 'ui.settings.network.show')}
        onClick={() => setVisible(!visible)}
      >
        {visible ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  )
}

function Options({
  title,
  summary,
  open,
  onOpenChange,
  children,
}: {
  title: string
  summary: string
  open: boolean
  onOpenChange: (value: boolean) => void
  children: ReactNode
}) {
  return (
    <Collapsible.Root open={open} onOpenChange={onOpenChange} className="border-t">
      <Collapsible.Trigger
        type="button"
        className="group flex w-full items-center justify-between gap-2 py-3 text-[13px] font-medium hover:text-primary"
      >
        <span className="shrink-0">{title}</span>
        <span className="ml-auto truncate text-xs font-normal text-muted-foreground">{summary}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground group-aria-expanded:rotate-180 motion-safe:transition-transform" />
      </Collapsible.Trigger>
      <Collapsible.Panel keepMounted className="expandable" inert={!open}>
        <div className="min-h-0 min-w-0">
          <div className="pb-4">{children}</div>
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

const connectionTypes = [
  ['local', Monitor, 'ui.env.localDocker'],
  ['ssh', Terminal, 'ui.env.sshRemote'],
  ['tcp_tls', Network, 'ui.env.tcpTls'],
] as const
const authMethods = [
  ['password', 'ui.environmentDialog.authPassword'],
  ['key_file', 'ui.env.keyFile'],
  ['agent', 'ui.env.agent'],
] as const
const proxyModes = [
  ['direct', 'ui.env.proxyDirect'],
  ['app_settings', 'ui.env.proxyAppSettings'],
  ['manual', 'ui.env.proxyManual'],
] as const
const advancedFields = [
  'sudo_password',
  'proxy_url',
  'proxy_username',
  'proxy_password',
  'proxy_jump',
  'docker_host_override',
] as const
const certificateFields = ['ca_cert_pem', 'client_cert_pem', 'client_key_pem'] as const

interface Props {
  environment?: Environment
  initialValues?: EnvironmentFormValues
  onClose: () => void
}

export function EnvironmentFormDialog({ environment, initialValues, onClose }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const [importing, setImporting] = useState(false)
  const create = useCreateEnvironment()
  const update = useUpdateEnvironment()
  const test = useTestEnvironmentConnection()
  const saving = create.isPending || update.isPending
  const busy = saving || test.isPending
  const previous = environment?.connection
  const defaults = environment
    ? environmentToFormValues(environment)
    : (initialValues ?? defaultEnvironmentFormValues())
  const [showAdvanced, setShowAdvanced] = useState(
    defaults.elevation_mode === 'sudo' ||
      defaults.proxy_mode !== 'direct' ||
      defaults.proxy_jump !== null ||
      !!defaults.docker_host_override
  )
  const [showOrganization, setShowOrganization] = useState(Boolean(defaults.group_name || defaults.tags))
  const [showCertificates, setShowCertificates] = useState(certificateFields.some((name) => !!defaults[name]))
  const form = useForm<EnvironmentFormValues>({
    resolver: zodResolver(environmentFormSchema(previous)),
    defaultValues: defaults,
  })
  const {
    register,
    watch,
    formState: { errors },
  } = form
  const values = watch()
  const { kind, auth_type: auth, tls_verify: verify } = values
  const rules = credentialRules(previous, values)
  const jumpEnabled = values.proxy_jump !== null
  const plainTcp = values.endpoint.trim().startsWith('tcp://')
  const sudo = values.elevation_mode === 'sudo'
  const reuse = auth === 'password' && values.reuse_ssh_password
  const advancedSummary = [
    sudo && 'sudo',
    values.proxy_mode === 'manual' && t('ui.env.customProxy'),
    values.proxy_mode === 'app_settings' && t('ui.env.proxyAppSettings'),
    jumpEnabled && t('ui.env.useJump'),
    values.docker_host_override.trim() && 'Docker Host',
  ]
    .filter(Boolean)
    .join(' · ')
  const set = <K extends keyof EnvironmentFormValues>(key: K, value: FieldPathValue<EnvironmentFormValues, K>) => {
    form.setValue(key, value, { shouldDirty: true })
    form.clearErrors(key)
  }
  const clearDraftSecretsOnTargetChange = () => {
    if (!previous) return
    // Reset drafts when leaving or returning to the saved target, once per transition.
    const changed = !isSameEnvironmentTarget(previous, form.getValues())
    if (changed === rules.changed) return
    if (kind === 'ssh') {
      form.resetField('password')
      form.resetField('passphrase')
      form.resetField('sudo_password')
      form.resetField('proxy_password')
    } else if (kind === 'tcp_tls') {
      form.resetField('client_key_pem')
    }
  }
  const revealErrors = () => {
    if (advancedFields.some((name) => form.getFieldState(name).invalid)) setShowAdvanced(true)
    if (certificateFields.some((name) => form.getFieldState(name).invalid)) setShowCertificates(true)
  }
  const testConnection = async () => {
    if (!(await form.trigger(connectionFields, { shouldFocus: true }))) return revealErrors()
    test.mutate(
      { source: 'draft', id: environment?.id ?? null, connection: toEnvironmentConnection(form.getValues()) },
      { onSettled: test.reset }
    )
  }
  const onSubmit = form.handleSubmit((values) => {
    const input = toEnvironmentInput(values)
    if (environment) update.mutate({ id: environment.id, input }, { onSuccess: onClose })
    else create.mutate(input, { onSuccess: onClose })
  }, revealErrors)
  const browse = async () => {
    try {
      const path = await pickFile({ title: t('ui.environmentDialog.keyPath') })
      if (path) set('key_path', path)
    } catch (error) {
      toastAppError(error)
    }
  }
  const field = (name: keyof EnvironmentFormValues, label: string, placeholder: string) => {
    const message = errors[name]?.message
    const props = {
      ...register(name, {
        onChange: name === 'proxy_url' || name === 'proxy_username' ? () => set('proxy_password', '') : undefined,
      }),
      id: id + name,
      'aria-invalid': !!message,
      'aria-describedby': message ? id + name + '-error' : undefined,
    }
    const secret = name === 'password' || name === 'passphrase' || name === 'sudo_password' || name === 'proxy_password'
    return (
      <div className="grid min-w-0 content-start gap-1.5 text-[13px]">
        <label className="font-medium" htmlFor={props.id}>
          {label}
        </label>
        {name.endsWith('_pem') ? (
          <Textarea
            {...props}
            placeholder={placeholder}
            className="field-sizing-fixed h-20 resize-none font-mono text-xs md:text-xs"
            autoComplete="off"
            spellCheck={false}
          />
        ) : secret ? (
          <SecretInput {...props} placeholder={placeholder} />
        ) : (
          <div className="flex min-w-0 gap-2">
            <Input
              {...props}
              placeholder={placeholder}
              autoFocus={name === 'name'}
              inputMode={name === 'port' ? 'numeric' : undefined}
              autoComplete="off"
              spellCheck={false}
            />
            {name === 'key_path' && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={t('ui.common.selectFile')}
                title={t('ui.common.selectFile')}
                onClick={() => void browse()}
              >
                <FolderOpen />
              </Button>
            )}
          </div>
        )}
        {message && (
          <p id={id + name + '-error'} role="alert" className="text-xs text-destructive">
            {translateIssue(message)}
          </p>
        )}
      </div>
    )
  }
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      animateHeight={false}
      disableClose={busy}
      icon={Server}
      title={environment ? t('ui.env.edit') : t('ui.env.add')}
      widthClassName="w-[min(640px,94vw)] min-w-0"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" className="mr-auto" disabled={busy} onClick={testConnection}>
            {test.isPending ? <Loader2 className="animate-spin" /> : <Zap />}
            {t('ui.environmentDialog.testConnection')}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {t('ui.common.cancel')}
          </Button>
          <Button form={id} type="submit" disabled={busy}>
            {saving && <Loader2 className="animate-spin" />}
            {environment ? t('ui.common.save') : t('ui.common.add')}
          </Button>
        </div>
      }
    >
      <form id={id} onChange={clearDraftSecretsOnTargetChange} onSubmit={onSubmit} noValidate>
        <fieldset className="-mb-3 min-w-0" disabled={busy}>
          {!environment && (
            <Tabs
              className="-mt-2 mb-4 border-b"
              value={kind}
              onValueChange={(value) => {
                set('kind', value as EnvironmentFormValues['kind'])
                form.clearErrors()
              }}
            >
              <TabsList
                variant="line"
                className="w-full gap-0 p-0 group-data-horizontal/tabs:h-10 [&_[data-slot=tabs-indicator]]:-bottom-px"
                aria-label={t('ui.env.type')}
              >
                {connectionTypes.map(([value, Icon, label]) => (
                  <TabsTrigger
                    key={value}
                    disabled={busy}
                    value={value}
                    className="px-1 max-sm:text-xs data-active:text-primary dark:data-active:text-primary"
                  >
                    <Icon className="max-sm:hidden" />
                    {t(label)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          <div className="space-y-4 pb-4">
            {rules.changed && (
              <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                {kind !== 'local' && t('ui.env.reenterCredentials') + ' '}
                {t('ui.env.targetChanged')}
              </p>
            )}
            {field('name', t('ui.environmentDialog.name'), t('ui.environmentDialog.namePlaceholder'))}
            <div className="flex items-center justify-between gap-2 border-t pt-3">
              <h3 className="text-sm font-semibold">{t('ui.env.connectionAuth')}</h3>
              {!environment && kind === 'ssh' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  title={t('ui.env.import')}
                  aria-label={t('ui.env.import')}
                  onClick={() => setImporting(true)}
                >
                  <FileInput />
                  <span className="max-sm:sr-only">{t('ui.env.import')}</span>
                </Button>
              )}
            </div>
            {kind === 'local' && (
              <div className="motion-enter space-y-3">
                {field(
                  'socket_path',
                  t('ui.env.socket'),
                  previous?.kind === 'local' && previous.socket_path === null
                    ? t('ui.env.autoSocket')
                    : '/var/run/docker.sock'
                )}
                {!environment && (
                  <LocalSockets
                    value={values.socket_path.trim()}
                    onSelect={(path) => {
                      set('socket_path', path)
                      if (!form.getValues('name').trim()) set('name', t('ui.env.localDocker'))
                    }}
                  />
                )}
              </div>
            )}
            {kind === 'ssh' && (
              <div className="motion-enter space-y-4">
                <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3 sm:grid-cols-[minmax(0,1.6fr)_5.5rem_minmax(0,1fr)]">
                  {field('host', t('ui.environmentDialog.host'), 'docker.example.com')}
                  {field('port', t('ui.environmentDialog.port'), '22')}
                  <div className="max-sm:col-span-2">
                    {field('username', t('ui.environmentDialog.username'), 'root')}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span className="font-medium">{t('ui.environmentDialog.authType')}</span>
                  <SegmentedControl
                    aria-label={t('ui.environmentDialog.authType')}
                    options={authMethods.map(([value, label]) => ({ value, label: t(label) }))}
                    disabled={busy}
                    value={auth}
                    onValueChange={(value) => {
                      set('auth_type', value)
                      form.clearErrors(['password', 'key_path', 'passphrase', 'sudo_password'])
                    }}
                  />
                </div>
                {auth === 'password' &&
                  field(
                    'password',
                    t('ui.environmentDialog.password'),
                    rules.keepPassword ? t('ui.settings.network.keep') : t('ui.env.loginHint')
                  )}
                {auth === 'key_file' && (
                  <div className="motion-enter grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                    {field('key_path', t('ui.environmentDialog.keyPath'), '~/.ssh/id_ed25519')}
                    {field(
                      'passphrase',
                      t(rules.requirePassphrase ? 'ui.env.passphraseRequired' : 'ui.env.passphrase'),
                      rules.keepPassphrase
                        ? t('ui.env.keepPassphrase')
                        : t(rules.requirePassphrase ? 'ui.env.enterPassphrase' : 'ui.env.passphraseHint')
                    )}
                  </div>
                )}
              </div>
            )}
            {kind === 'tcp_tls' && (
              <div className="motion-enter space-y-4">
                {field('endpoint', t('ui.env.endpoint'), 'https://docker.example.com:2376')}
                <label className="flex items-center justify-between text-[13px] font-medium">
                  {t('ui.env.verify')}
                  <Switch
                    checked={!plainTcp && verify}
                    onCheckedChange={(value) => set('tls_verify', value)}
                    disabled={busy || plainTcp}
                  />
                </label>
                {(plainTcp || !verify) && (
                  <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                    {plainTcp ? t('ui.env.plainTcp') : t('ui.env.noVerify')}
                  </p>
                )}
              </div>
            )}
          </div>
          {kind === 'ssh' && (
            <Options
              title={t('ui.env.advanced')}
              summary={advancedSummary}
              open={showAdvanced}
              onOpenChange={setShowAdvanced}
            >
              <div className="divide-y rounded-xl border bg-card text-[13px] text-card-foreground">
                <div className="space-y-3 px-3 py-2.5">
                  <label className="flex items-center justify-between text-[13px] font-medium">
                    {t('ui.env.elevation')}
                    <Switch
                      disabled={busy}
                      checked={sudo}
                      onCheckedChange={(enabled) => {
                        set('elevation_mode', enabled ? 'sudo' : 'none')
                        form.clearErrors('sudo_password')
                      }}
                    />
                  </label>
                  {sudo && (
                    <div className="motion-enter space-y-3">
                      {auth === 'password' && (
                        <label className="flex items-center justify-between text-[13px]">
                          {t('ui.env.reuseLoginPassword')}
                          <Switch
                            disabled={busy}
                            checked={reuse}
                            onCheckedChange={(checked) => {
                              set('reuse_ssh_password', checked)
                              form.clearErrors('sudo_password')
                            }}
                          />
                        </label>
                      )}
                      {!reuse &&
                        field(
                          'sudo_password',
                          t(rules.requireSudo || rules.keepSudo ? 'ui.sudo.label' : 'ui.env.sudoOptional'),
                          rules.keepSudo
                            ? t('ui.settings.network.keep')
                            : t(rules.requireSudo ? 'ui.env.enterSudo' : 'ui.env.sudoHint')
                        )}
                    </div>
                  )}
                </div>
                <div className="space-y-3 px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{t('ui.env.networkProxy')}</span>
                    <SegmentedControl
                      aria-label={t('ui.env.networkProxy')}
                      value={values.proxy_mode}
                      options={proxyModes.map(([value, label]) => ({ value, label: t(label) }))}
                      disabled={busy}
                      onValueChange={(mode) => {
                        set('proxy_mode', mode)
                        set('proxy_password', '')
                        form.clearErrors(['proxy_url', 'proxy_username'])
                      }}
                    />
                  </div>
                  {values.proxy_mode === 'manual' && (
                    <div className="motion-enter grid gap-3 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        {field('proxy_url', t('ui.settings.network.url'), 'http://127.0.0.1:7890')}
                      </div>
                      {field('proxy_username', t('ui.settings.network.username'), t('ui.settings.network.optional'))}
                      {field(
                        'proxy_password',
                        t('ui.settings.network.password'),
                        rules.keepProxy ? t('ui.settings.network.keep') : t('ui.env.proxyPassword')
                      )}
                    </div>
                  )}
                </div>
                <div className="space-y-3 px-3 py-2.5">
                  <label className="flex items-center justify-between font-medium">
                    {t('ui.env.useJump')}
                    <Switch
                      disabled={busy}
                      checked={jumpEnabled}
                      onCheckedChange={(enabled) => {
                        set('proxy_jump', enabled ? '' : null)
                        clearDraftSecretsOnTargetChange()
                      }}
                    />
                  </label>
                  {jumpEnabled && field('proxy_jump', t('ui.env.proxy'), t('ui.env.jumpExample'))}
                </div>
                <div className="px-3 py-2.5">
                  {field('docker_host_override', t('ui.env.override'), 'unix:///var/run/docker.sock')}
                </div>
              </div>
            </Options>
          )}
          {kind === 'tcp_tls' && (
            <Options
              title={t('ui.environmentDialog.certificates')}
              summary={[
                values.ca_cert_pem.trim() && 'CA',
                (values.client_cert_pem.trim() || values.client_key_pem.trim()) && 'mTLS',
              ]
                .filter(Boolean)
                .join(' · ')}
              open={showCertificates}
              onOpenChange={setShowCertificates}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  {field('ca_cert_pem', t('ui.env.ca'), '-----BEGIN CERTIFICATE-----')}
                </div>
                {field('client_cert_pem', t('ui.env.cert'), '-----BEGIN CERTIFICATE-----')}
                {field(
                  'client_key_pem',
                  t(values.client_cert_pem.trim() && !rules.keepClientKey ? 'ui.env.keyRequired' : 'ui.env.key'),
                  rules.keepClientKey ? t('ui.env.keep') : '-----BEGIN PRIVATE KEY-----'
                )}
              </div>
            </Options>
          )}
          <Options
            title={t('ui.environmentDialog.organization')}
            summary={[values.group_name.trim(), values.tags.trim()].filter(Boolean).join(' · ')}
            open={showOrganization}
            onOpenChange={setShowOrganization}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {field('group_name', t('ui.env.group'), t('ui.env.groupExample'))}
              {field('tags', t('ui.env.tags'), t('ui.env.tagsExample'))}
            </div>
          </Options>
        </fieldset>
      </form>
      <DialogPresence>
        {importing && (
          <SshConfigImportDialog
            onClose={() => setImporting(false)}
            onSelect={(host) => {
              const { group_name, tags } = form.getValues()
              form.reset({ ...sshConfigToFormValues(host), group_name, tags })
              setShowAdvanced(!!host.proxy_jump)
              setImporting(false)
            }}
          />
        )}
      </DialogPresence>
    </StandardDialog>
  )
}
