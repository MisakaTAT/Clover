import { useId, useState, type ComponentProps, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { cn } from '@/shared/lib/utils'
import { useForm, type FieldPathValue } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import {
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  KeyRound,
  Loader2,
  Monitor,
  Network,
  Server,
  ShieldCheck,
  Tags,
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
import { SshConfigPicker } from '@/features/environments/ui/ssh-config-picker'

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
const groups = {
  connection: {
    title: 'ui.environmentDialog.connection',
    fields: ['name', 'socket_path', 'host', 'port', 'username', 'password', 'key_path', 'passphrase', 'endpoint'],
  },
  docker: {
    title: 'ui.environmentDialog.dockerAccess',
    fields: ['sudo_password', 'docker_host_override'],
  },
  network: {
    title: 'ui.environmentDialog.network',
    fields: ['proxy_url', 'proxy_username', 'proxy_password', 'proxy_jump'],
  },
  certificates: {
    title: 'ui.environmentDialog.certificates',
    fields: ['ca_cert_pem', 'client_cert_pem', 'client_key_pem'],
  },
  organization: {
    title: 'ui.environmentDialog.organization',
    fields: ['group_name', 'tags'],
  },
} as const

type Group = keyof typeof groups

const navigation = {
  local: [
    ['connection', Monitor],
    ['organization', Tags],
  ],
  ssh: [
    ['connection', Server],
    ['docker', KeyRound],
    ['network', Globe],
    ['organization', Tags],
  ],
  tcp_tls: [
    ['connection', Network],
    ['certificates', ShieldCheck],
    ['organization', Tags],
  ],
} as const

function GroupPanel({ id, group, active, children }: { id: string; group: Group; active: Group; children: ReactNode }) {
  return (
    <section
      id={id + group}
      hidden={active !== group}
      aria-labelledby={id + group + '-tab'}
      className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 sm:p-5"
    >
      {children}
    </section>
  )
}

function revealNavigationItem(button: HTMLButtonElement | null) {
  button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

interface Props {
  environment?: Environment
  initialValues?: EnvironmentFormValues
  initialImport?: boolean
  onClose: () => void
}

export function EnvironmentFormDialog({ environment, initialValues, initialImport = false, onClose }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const [importing, setImporting] = useState(initialImport)
  const create = useCreateEnvironment()
  const update = useUpdateEnvironment()
  const test = useTestEnvironmentConnection()
  const saving = create.isPending || update.isPending
  const busy = saving || test.isPending
  const previous = environment?.connection
  const defaults = environment
    ? environmentToFormValues(environment)
    : (initialValues ?? defaultEnvironmentFormValues())
  const [activeGroup, setActiveGroup] = useState<Group>('connection')
  const form = useForm<EnvironmentFormValues>({
    resolver: zodResolver(environmentFormSchema(previous)),
    defaultValues: defaults,
    shouldFocusError: false,
  })
  const {
    register,
    watch,
    formState: { errors },
  } = form
  const values = watch()
  const { kind, auth_type: auth, tls_verify: verify } = values
  const activeIndex = navigation[kind].findIndex(([group]) => group === activeGroup)
  const rules = credentialRules(previous, values)
  const jumpEnabled = values.proxy_jump !== null
  const plainTcp = values.endpoint.trim().startsWith('tcp://')
  const sudo = values.elevation_mode === 'sudo'
  const reuse = auth === 'password' && values.reuse_ssh_password
  const configured = {
    connection: (kind === 'tcp_tls' && !verify) || (kind === 'ssh' && auth !== 'password'),
    docker: sudo || !!values.docker_host_override.trim(),
    network: values.proxy_mode !== 'direct' || jumpEnabled,
    certificates: groups.certificates.fields.some((name) => !!values[name].trim()),
    organization: !!(values.group_name.trim() || values.tags.trim()),
  }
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
  const revealErrors = (scope?: readonly (keyof EnvironmentFormValues)[]) => {
    for (const [group] of navigation[kind]) {
      const field = groups[group].fields.find(
        (name) => (!scope || scope.includes(name)) && form.getFieldState(name).invalid
      )
      if (field) {
        // Make the panel visible before focusing its registered input.
        flushSync(() => setActiveGroup(group))
        form.setFocus(field)
        return
      }
    }
  }
  const testConnection = async () => {
    if (!(await form.trigger(connectionFields))) return revealErrors(connectionFields)
    test.mutate(
      { source: 'draft', id: environment?.id ?? null, connection: toEnvironmentConnection(form.getValues()) },
      { onSettled: test.reset }
    )
  }
  const onSubmit = form.handleSubmit(
    (values) => {
      const input = toEnvironmentInput(values)
      if (environment) update.mutate({ id: environment.id, input }, { onSuccess: onClose })
      else create.mutate(input, { onSuccess: onClose })
    },
    () => revealErrors()
  )
  const browse = async () => {
    try {
      const path = await pickFile({ title: t('ui.environmentDialog.keyPath') })
      if (path) set('key_path', path)
    } catch (error) {
      toastAppError(error)
    }
  }
  const field = (name: keyof EnvironmentFormValues, label: string, placeholder: string, action?: ReactNode) => {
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
        <div className="flex items-center justify-between gap-2">
          <label
            className={cn(
              'font-medium',
              name === 'name' || name === 'docker_host_override'
                ? 'text-sm font-semibold'
                : 'text-xs text-muted-foreground'
            )}
            htmlFor={props.id}
          >
            {label}
          </label>
          {action}
        </div>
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
              autoFocus={name === 'name' && !initialImport}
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
      widthClassName="w-[min(780px,94vw)] min-w-0"
      bodyClassName="flex min-h-0 flex-col overflow-hidden p-0"
      headerActions={
        !environment && (
          <Tabs
            value={kind}
            onValueChange={(value) => {
              set('kind', value as EnvironmentFormValues['kind'])
              setActiveGroup('connection')
              setImporting(false)
              form.clearErrors()
            }}
          >
            <TabsList className="p-0.5" aria-label={t('ui.env.type')}>
              {connectionTypes.map(([value, Icon, label]) => (
                <TabsTrigger
                  key={value}
                  disabled={busy}
                  value={value}
                  title={t(label)}
                  className="flex-none px-2 text-xs sm:px-3 data-active:[&_svg]:text-primary"
                >
                  <Icon />
                  <span className="max-[560px]:sr-only">{t(label)}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )
      }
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
      <form
        className="h-[64vh] min-h-0 min-w-0 sm:h-[min(400px,60vh)]"
        id={id}
        onChange={clearDraftSecretsOnTargetChange}
        onSubmit={onSubmit}
        noValidate
      >
        <fieldset className="h-full min-w-0" disabled={busy}>
          <div className="flex h-full min-h-0 flex-col">
            {rules.changed && (
              <p
                role="status"
                className="shrink-0 border-b bg-muted/30 px-4 py-2 text-xs leading-relaxed text-muted-foreground"
              >
                {kind !== 'local' && t('ui.env.reenterCredentials') + ' '}
                {t('ui.env.targetChanged')}
              </p>
            )}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col sm:flex-row">
              <nav
                aria-label={t('ui.environmentDialog.sections')}
                className="relative isolate flex shrink-0 scroll-px-2 gap-1 overflow-x-auto border-b bg-muted/20 p-2 sm:w-48 sm:flex-col sm:overflow-y-auto sm:border-r sm:border-b-0"
              >
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-2 top-2 -z-10 hidden h-10 pb-1 motion-safe:transition-transform motion-safe:duration-200 sm:block"
                  style={{ transform: 'translateY(' + activeIndex * 100 + '%)' }}
                >
                  <span className="block h-full rounded-md bg-background shadow-xs ring-1 ring-border/60" />
                </span>
                {navigation[kind].map(([group, Icon]) => {
                  const selected = activeGroup === group
                  const invalid = groups[group].fields.some((name) => !!errors[name])
                  return (
                    <button
                      type="button"
                      key={group}
                      ref={selected ? revealNavigationItem : undefined}
                      id={id + group + '-tab'}
                      aria-controls={id + group}
                      aria-current={selected ? 'true' : undefined}
                      aria-invalid={invalid}
                      aria-description={
                        !invalid && configured[group] ? t('ui.environmentDialog.configured') : undefined
                      }
                      onClick={() => setActiveGroup(group)}
                      className={cn(
                        'flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring sm:h-9 sm:text-[13px]',
                        selected
                          ? 'text-foreground max-sm:bg-background max-sm:shadow-xs max-sm:ring-1 max-sm:ring-border/60'
                          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                      )}
                    >
                      <Icon aria-hidden className="size-4 shrink-0" />
                      {t(groups[group].title)}
                      {(invalid || configured[group]) && (
                        <span
                          aria-hidden
                          className={cn(
                            'ml-auto size-1.5 shrink-0 rounded-full',
                            invalid ? 'bg-destructive' : 'bg-primary/70'
                          )}
                        />
                      )}
                    </button>
                  )
                })}
              </nav>
              <GroupPanel id={id} group="connection" active={activeGroup}>
                {field(
                  'name',
                  t('ui.environmentDialog.name'),
                  t('ui.environmentDialog.namePlaceholder'),
                  !environment && kind === 'ssh' && (
                    <SshConfigPicker
                      open={importing}
                      onOpenChange={setImporting}
                      onSelect={(host) => {
                        const { group_name, tags } = form.getValues()
                        form.reset({ ...sshConfigToFormValues(host), group_name, tags })
                        setActiveGroup('connection')
                        setImporting(false)
                      }}
                    />
                  )
                )}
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
                  <>
                    <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3 sm:grid-cols-[minmax(0,1.6fr)_5.5rem_minmax(0,1fr)]">
                      {field('host', t('ui.environmentDialog.host'), 'docker.example.com')}
                      {field('port', t('ui.environmentDialog.port'), '22')}
                      <div className="max-sm:col-span-2">
                        {field('username', t('ui.environmentDialog.username'), 'root')}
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
                      {auth === 'agent' && (
                        <p className="text-xs text-muted-foreground">{t('ui.environmentDialog.agentDesc')}</p>
                      )}
                    </div>
                  </>
                )}
                {kind === 'tcp_tls' && (
                  <div className="motion-enter space-y-4">
                    {field('endpoint', t('ui.env.endpoint'), 'https://docker.example.com:2376')}
                    <div className="space-y-2 border-t pt-4">
                      <label className="flex min-h-6 items-center justify-between gap-3 text-sm font-semibold">
                        {t('ui.env.verify')}
                        <Switch
                          checked={!plainTcp && verify}
                          onCheckedChange={(value) => set('tls_verify', value)}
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
              </GroupPanel>
              {kind === 'ssh' && (
                <>
                  <GroupPanel id={id} group="docker" active={activeGroup}>
                    <div className="space-y-3">
                      <label className="flex min-h-6 items-center justify-between gap-3 text-sm font-semibold">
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
                        <div className="motion-enter space-y-3 pl-3 sm:pl-4">
                          {auth === 'password' && (
                            <label className="flex min-h-6 items-center justify-between gap-3 text-xs text-muted-foreground">
                              {t('ui.env.reuseLoginPassword')}
                              <Switch
                                size="sm"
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
                    <div className="border-t pt-4">
                      {field('docker_host_override', t('ui.env.override'), 'unix:///var/run/docker.sock')}
                    </div>
                  </GroupPanel>
                  <GroupPanel id={id} group="network" active={activeGroup}>
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{t('ui.env.networkProxy')}</span>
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
                        <div className="motion-enter grid gap-3 pl-3 sm:grid-cols-2 sm:pl-4">
                          <div className="sm:col-span-2">
                            {field('proxy_url', t('ui.settings.network.url'), 'http://127.0.0.1:7890')}
                          </div>
                          {field(
                            'proxy_username',
                            t('ui.settings.network.username'),
                            t('ui.settings.network.optional')
                          )}
                          {field(
                            'proxy_password',
                            t('ui.settings.network.password'),
                            rules.keepProxy ? t('ui.settings.network.keep') : t('ui.env.proxyPassword')
                          )}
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
                            set('proxy_jump', enabled ? '' : null)
                            clearDraftSecretsOnTargetChange()
                          }}
                        />
                      </label>
                      {jumpEnabled && (
                        <div className="motion-enter pl-3 sm:pl-4">
                          {field('proxy_jump', t('ui.env.proxy'), t('ui.env.jumpExample'))}
                        </div>
                      )}
                    </div>
                  </GroupPanel>
                </>
              )}
              {kind === 'tcp_tls' && (
                <GroupPanel id={id} group="certificates" active={activeGroup}>
                  <div className="grid gap-4 sm:grid-cols-2">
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
                </GroupPanel>
              )}
              <GroupPanel id={id} group="organization" active={activeGroup}>
                <div className="grid gap-3 sm:grid-cols-2">
                  {field('group_name', t('ui.env.group'), t('ui.env.groupExample'))}
                  {field('tags', t('ui.env.tags'), t('ui.env.tagsExample'))}
                </div>
              </GroupPanel>
            </div>
          </div>
        </fieldset>
      </form>
    </StandardDialog>
  )
}
