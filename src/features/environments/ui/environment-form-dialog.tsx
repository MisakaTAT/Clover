import { DialogPresence } from '@/shared/components/dialog-presence'
import { useId, useState, type ReactNode } from 'react'
import { Collapsible } from '@base-ui/react/collapsible'
import { useForm, type FieldPathValue } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import { ChevronDown, FileInput, FolderOpen, Loader2, Monitor, Network, Server, Terminal, Zap } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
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
  defaultEnvironmentFormValues,
  environmentFormSchema,
  environmentToFormValues,
  sshConfigToFormValues,
  toEnvironmentConnection,
  toEnvironmentInput,
  type Environment,
  type EnvironmentFormValues,
} from '@/features/environments/model/environment-schema'
import { LocalSockets } from '@/features/environments/ui/local-sockets'
import { SshConfigImportDialog } from '@/features/environments/ui/ssh-config-import-dialog'

function Options({
  title,
  open,
  onOpenChange,
  children,
}: {
  title: string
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
        {title}
        <ChevronDown className="size-4 text-muted-foreground group-aria-expanded:rotate-180 motion-safe:transition-transform" />
      </Collapsible.Trigger>
      <Collapsible.Panel keepMounted className="expandable" inert={!open}>
        <div className="min-h-0 min-w-0">
          <div className="grid gap-3 pb-4 sm:grid-cols-2">{children}</div>
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

const connectionTypes = [
  ['local', Monitor, 'ui.env.localDocker'],
  ['ssh', Terminal, 'ui.env.ssh'],
  ['tcp_tls', Network, 'ui.env.tcpTls'],
] as const
const authMethods = [
  ['password', 'ui.environmentDialog.authPassword'],
  ['key_file', 'ui.env.keyFile'],
  ['agent', 'ui.env.agent'],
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
  const [showOverride, setShowOverride] = useState(!!defaults.docker_host_override)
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
  const kind = watch('kind')
  const auth = watch('auth_type')
  const verify = watch('tls_verify')
  const jumpEnabled = watch('proxy_jump') !== null
  const plainTcp = watch('endpoint').trim().startsWith('tcp://')
  const set = <K extends keyof EnvironmentFormValues>(key: K, value: FieldPathValue<EnvironmentFormValues, K>) => {
    form.setValue(key, value, { shouldDirty: true })
    form.clearErrors(key)
  }
  const revealErrors = () => {
    if (form.getFieldState('docker_host_override').invalid) setShowOverride(true)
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
  const field = (name: keyof EnvironmentFormValues, label: string, placeholder?: string, action?: ReactNode) => {
    const message = errors[name]?.message
    const props = {
      ...register(name),
      id: id + name,
      placeholder,
      readOnly:
        !!environment &&
        ['socket_path', 'host', 'port', 'username', 'proxy_jump', 'docker_host_override', 'endpoint'].includes(name),
      'aria-invalid': !!message,
      'aria-describedby': message ? id + name + '-error' : undefined,
    }
    const secret = name === 'password' || name === 'passphrase'
    return (
      <div className="grid min-w-0 gap-1.5 text-[13px]">
        <label className={name === 'docker_host_override' ? 'sr-only' : 'block font-medium'} htmlFor={props.id}>
          {label}
        </label>
        {name.endsWith('_pem') ? (
          <Textarea
            {...props}
            className="field-sizing-fixed h-20 resize-none font-mono text-xs md:text-xs"
            autoComplete="off"
            spellCheck={false}
          />
        ) : (
          <div className="flex min-w-0 gap-2">
            <Input
              {...props}
              autoFocus={name === 'name'}
              className="read-only:bg-muted/60 read-only:text-muted-foreground"
              type={secret ? 'password' : 'text'}
              inputMode={name === 'port' ? 'numeric' : undefined}
              autoComplete={secret ? 'new-password' : 'off'}
              spellCheck={false}
            />
            {action}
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
      <form id={id} onSubmit={onSubmit} noValidate>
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
            {field(
              'name',
              t('ui.environmentDialog.name'),
              t('ui.environmentDialog.namePlaceholder'),
              !environment && kind === 'ssh' && (
                <Button
                  type="button"
                  variant="outline"
                  title={t('ui.env.import')}
                  aria-label={t('ui.env.import')}
                  onClick={() => setImporting(true)}
                >
                  <FileInput />
                  <span className="max-sm:sr-only">{t('ui.env.import')}</span>
                </Button>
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
                    value={watch('socket_path').trim()}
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
                  {field('port', t('ui.environmentDialog.port'))}
                  <div className="max-sm:col-span-2">{field('username', t('ui.environmentDialog.username'))}</div>
                </div>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]">
                  <span className="font-medium" id={id + 'auth'}>
                    {t('ui.environmentDialog.authType')}
                  </span>
                  <RadioGroup
                    aria-labelledby={id + 'auth'}
                    className="flex w-auto flex-wrap gap-x-5 gap-y-2"
                    disabled={busy}
                    value={auth}
                    onValueChange={(value) => {
                      set('auth_type', value as EnvironmentFormValues['auth_type'])
                      form.clearErrors(['password', 'key_path'])
                    }}
                  >
                    {authMethods.map(([value, label]) => (
                      <label key={value} className="flex cursor-pointer items-center gap-2">
                        <RadioGroupItem value={value} />
                        {t(label)}
                      </label>
                    ))}
                  </RadioGroup>
                </div>
                {auth === 'password' &&
                  field(
                    'password',
                    t('ui.environmentDialog.password'),
                    previous?.kind === 'ssh' && previous.auth.type === auth ? t('ui.env.keep') : undefined
                  )}
                {auth === 'key_file' && (
                  <div className="motion-enter grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                    {field('key_path', t('ui.environmentDialog.keyPath'), '~/.ssh/id_ed25519')}
                    {field(
                      'passphrase',
                      t('ui.env.passphrase'),
                      previous?.kind === 'ssh' && previous.auth.type === auth ? t('ui.env.keep') : undefined
                    )}
                  </div>
                )}
                {!environment && (
                  <label className="flex items-center justify-between text-[13px] font-medium">
                    {t('ui.env.useJump')}
                    <Switch
                      disabled={busy}
                      checked={jumpEnabled}
                      onCheckedChange={(enabled) => set('proxy_jump', enabled ? '' : null)}
                    />
                  </label>
                )}
                {jumpEnabled && field('proxy_jump', t('ui.env.proxy'), t('ui.env.jumpExample'))}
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
          {kind === 'ssh' && (!environment || defaults.docker_host_override) && (
            <Options title={t('ui.env.override')} open={showOverride} onOpenChange={setShowOverride}>
              <div className="sm:col-span-2">
                {field('docker_host_override', t('ui.env.override'), 'unix:///var/run/docker.sock')}
              </div>
            </Options>
          )}
          {kind === 'tcp_tls' && (
            <Options
              title={t('ui.environmentDialog.certificates')}
              open={showCertificates}
              onOpenChange={setShowCertificates}
            >
              <div className="sm:col-span-2">{field('ca_cert_pem', t('ui.env.ca'))}</div>
              {field('client_cert_pem', t('ui.env.cert'))}
              {field('client_key_pem', t('ui.env.key'), previous?.kind === 'tcp_tls' ? t('ui.env.keep') : undefined)}
            </Options>
          )}
          <Options
            title={t('ui.environmentDialog.organization')}
            open={showOrganization}
            onOpenChange={setShowOrganization}
          >
            {field('group_name', t('ui.env.group'))}
            {field('tags', t('ui.env.tags'))}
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
              setImporting(false)
            }}
          />
        )}
      </DialogPresence>
    </StandardDialog>
  )
}
