import { useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { useForm, type FieldPathValue } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslation } from 'react-i18next'
import { Loader2, Server, Zap } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/shared/components/tabs'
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
  toEnvironmentConnection,
  toEnvironmentInput,
  type Environment,
  type EnvironmentFormValues,
} from '@/features/environments/model/environment-schema'
import {
  connectionTypes,
  environmentFormGroups as groups,
  environmentFormNavigation as navigation,
  type EnvironmentGroup,
} from '@/features/environments/ui/environment-form-config'
import {
  CertificatesSection,
  ConnectionSection,
  OrganizationSection,
  SshDockerSection,
  SshNetworkSection,
} from '@/features/environments/ui/environment-form-sections'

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
  const [activeGroup, setActiveGroup] = useState<EnvironmentGroup>('connection')
  const form = useForm<EnvironmentFormValues>({
    resolver: zodResolver(environmentFormSchema(previous)),
    defaultValues: defaults,
    shouldFocusError: false,
  })
  const {
    watch,
    formState: { errors },
  } = form
  const values = watch()
  const { kind, auth_type: auth, tls_verify: verify } = values
  const activeIndex = navigation[kind].findIndex(([group]) => group === activeGroup)
  const rules = credentialRules(previous, values)
  const jumpEnabled = values.proxy_jump !== null
  const sudo = values.elevation_mode === 'sudo'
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
    (submitted) => {
      const input = toEnvironmentInput(submitted)
      if (environment) update.mutate({ id: environment.id, input }, { onSuccess: onClose })
      else create.mutate(input, { onSuccess: onClose })
    },
    () => revealErrors()
  )
  const browseKeyPath = () => {
    void pickFile({ title: t('ui.environmentDialog.keyPath') })
      .then((path) => {
        if (path) set('key_path', path)
      })
      .catch((error) => toastAppError(error))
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
                        'flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring sm:h-9 sm:text-compact',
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
              <ConnectionSection
                id={id}
                form={form}
                values={values}
                activeGroup={activeGroup}
                busy={busy}
                rules={rules}
                environment={environment}
                importing={importing}
                initialImport={initialImport}
                onImportingChange={setImporting}
                onSelectGroup={setActiveGroup}
                onSetField={set}
                onBrowseKeyPath={browseKeyPath}
              />
              {kind === 'ssh' && (
                <>
                  <SshDockerSection
                    id={id}
                    form={form}
                    values={values}
                    activeGroup={activeGroup}
                    busy={busy}
                    rules={rules}
                    onSetField={set}
                  />
                  <SshNetworkSection
                    id={id}
                    form={form}
                    values={values}
                    activeGroup={activeGroup}
                    busy={busy}
                    rules={rules}
                    onSetField={set}
                    onTargetChange={clearDraftSecretsOnTargetChange}
                  />
                </>
              )}
              {kind === 'tcp_tls' && (
                <CertificatesSection
                  id={id}
                  form={form}
                  values={values}
                  activeGroup={activeGroup}
                  rules={rules}
                  onSetField={set}
                />
              )}
              <OrganizationSection id={id} form={form} activeGroup={activeGroup} onSetField={set} />
            </div>
          </div>
        </fieldset>
      </form>
    </StandardDialog>
  )
}
