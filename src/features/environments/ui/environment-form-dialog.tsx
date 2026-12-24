import { DialogPresence } from '@/shared/components/dialog-presence'
import { useId, useState } from 'react'
import { useForm, type FieldPathValue } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import { FileInput, FolderOpen, Loader2, Server, Zap } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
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
  const form = useForm<EnvironmentFormValues>({
    resolver: zodResolver(environmentFormSchema(previous)),
    defaultValues: environment
      ? environmentToFormValues(environment)
      : (initialValues ?? defaultEnvironmentFormValues()),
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
  const testConnection = async () => {
    if (!(await form.trigger(connectionFields, { shouldFocus: true }))) return
    test.mutate(
      { source: 'draft', id: environment?.id ?? null, connection: toEnvironmentConnection(form.getValues()) },
      { onSettled: test.reset }
    )
  }
  const onSubmit = form.handleSubmit((values) => {
    const input = toEnvironmentInput(values)
    if (environment) update.mutate({ id: environment.id, input }, { onSuccess: onClose })
    else create.mutate(input, { onSuccess: onClose })
  })
  const browse = async () => {
    try {
      const path = await pickFile({ title: t('ui.environmentDialog.keyPath') })
      if (path) set('key_path', path)
    } catch (error) {
      toastAppError(error)
    }
  }
  const field = (name: keyof EnvironmentFormValues, label: string, placeholder?: string) => {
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
      <div className="min-w-0 space-y-1.5 text-xs">
        <label className="font-medium" htmlFor={props.id}>
          {label}
        </label>
        {name.endsWith('_pem') ? (
          <Textarea {...props} className="max-h-32 font-mono md:text-xs" autoComplete="off" spellCheck={false} />
        ) : (
          <div className="flex gap-2">
            <Input
              {...props}
              type={secret ? 'password' : 'text'}
              inputMode={name === 'port' ? 'numeric' : undefined}
              autoComplete={secret ? 'new-password' : 'off'}
              spellCheck={false}
            />
            {name === 'key_path' && (
              <Button type="button" variant="outline" title={t('ui.common.selectFile')} onClick={() => void browse()}>
                <FolderOpen />
                {t('ui.common.selectFile')}
              </Button>
            )}
          </div>
        )}
        {message && (
          <p id={id + name + '-error'} role="alert" className="text-destructive">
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
      disableClose={busy}
      icon={Server}
      title={environment ? t('ui.env.edit') : t('ui.env.add')}
      widthClassName="w-[min(600px,94vw)] min-w-0"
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
        <fieldset className="min-w-0 space-y-4" disabled={busy}>
          <Tabs
            value={kind}
            onValueChange={(value) => {
              set('kind', value as EnvironmentFormValues['kind'])
              form.clearErrors()
            }}
          >
            <TabsList className="w-full" aria-label={t('ui.env.type')}>
              <TabsTrigger disabled={!!environment && kind !== 'local'} value="local">
                {t('ui.env.localDocker')}
              </TabsTrigger>
              <TabsTrigger disabled={!!environment && kind !== 'ssh'} value="ssh">
                {t('ui.env.ssh')}
              </TabsTrigger>
              <TabsTrigger disabled={!!environment && kind !== 'tcp_tls'} value="tcp_tls">
                {t('ui.env.tcpTls')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {!environment && kind === 'ssh' && (
            <Button type="button" variant="outline" className="w-full" onClick={() => setImporting(true)}>
              <FileInput />
              {t('ui.env.import')}
            </Button>
          )}
          {field('name', t('ui.common.name'))}
          {kind === 'local' && (
            <>
              {!environment && (
                <LocalSockets
                  value={watch('socket_path')}
                  onSelect={(path) => {
                    set('socket_path', path)
                    if (!form.getValues('name')) set('name', t('ui.env.localDocker'))
                  }}
                />
              )}
              {field(
                'socket_path',
                t('ui.env.socket'),
                previous?.kind === 'local' && previous.socket_path === null ? t('ui.env.autoSocket') : undefined
              )}
            </>
          )}
          {kind === 'ssh' && (
            <>
              <div className="grid grid-cols-[1fr_5rem_1fr] gap-3">
                {field('host', t('ui.environmentDialog.host'))}
                {field('port', t('ui.environmentDialog.port'))}
                {field('username', t('ui.environmentDialog.username'))}
              </div>
              <Tabs
                value={auth}
                onValueChange={(value) => {
                  set('auth_type', value as EnvironmentFormValues['auth_type'])
                  form.clearErrors(['password', 'key_path'])
                }}
              >
                <span className="text-xs font-medium">{t('ui.environmentDialog.authType')}</span>
                <TabsList className="w-full" aria-label={t('ui.environmentDialog.authType')}>
                  <TabsTrigger value="password">{t('ui.environmentDialog.authPassword')}</TabsTrigger>
                  <TabsTrigger value="key_file">{t('ui.env.keyFile')}</TabsTrigger>
                  <TabsTrigger value="agent">{t('ui.env.agent')}</TabsTrigger>
                </TabsList>
              </Tabs>
              {auth === 'password' &&
                field(
                  'password',
                  t('ui.environmentDialog.password'),
                  previous?.kind === 'ssh' && previous.auth.type === auth ? t('ui.env.keep') : undefined
                )}
              {auth === 'key_file' && (
                <>
                  {field('key_path', t('ui.environmentDialog.keyPath'))}
                  {field(
                    'passphrase',
                    t('ui.env.passphrase'),
                    previous?.kind === 'ssh' && previous.auth.type === auth ? t('ui.env.keep') : undefined
                  )}
                </>
              )}
              {field('docker_host_override', t('ui.env.override'), 'unix:///var/run/docker.sock')}
              {!environment && (
                <label className="flex items-center justify-between text-sm">
                  {t('ui.env.useJump')}
                  <Switch checked={jumpEnabled} onCheckedChange={(enabled) => set('proxy_jump', enabled ? '' : null)} />
                </label>
              )}
              {jumpEnabled && field('proxy_jump', t('ui.env.proxy'), t('ui.env.jumpExample'))}
            </>
          )}
          {kind === 'tcp_tls' && (
            <>
              {field('endpoint', t('ui.env.endpoint'), 'https://docker.example.com:2376')}
              <label className="flex items-center justify-between text-sm">
                {t('ui.env.verify')}
                <Switch
                  checked={!plainTcp && verify}
                  onCheckedChange={(value) => set('tls_verify', value)}
                  disabled={plainTcp}
                />
              </label>
              {(plainTcp || !verify) && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {plainTcp ? t('ui.env.plainTcp') : t('ui.env.noVerify')}
                </p>
              )}
              {field('ca_cert_pem', t('ui.env.ca'))}
              {field('client_cert_pem', t('ui.env.cert'))}
              {field('client_key_pem', t('ui.env.key'), previous?.kind === 'tcp_tls' ? t('ui.env.keep') : undefined)}
            </>
          )}
          <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
            {field('group_name', t('ui.env.group'))}
            {field('tags', t('ui.env.tags'))}
          </div>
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
