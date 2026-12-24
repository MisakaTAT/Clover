import { LoadingState, FilterSelect } from '@/shared/components'
import { useState } from 'react'
import { useLocation } from 'wouter'
import { environmentPath } from '@/shared/lib/app-router'
import { defaultStackName, validStackName } from '@/features/stacks/model/env-vars'
import { useAdoptStack } from '@/features/stacks/api/use-stacks'
import { StackNameField } from '@/features/stacks/ui/stack-editors'
import { getErrorMessage, normalizeAppError } from '@/shared/lib/errors'
import { Controller, useForm } from 'react-hook-form'
import { ChevronDown, FileCode2, Globe, Loader2, Stone } from 'lucide-react'
import { useAppDetail, useInstallApp } from '@/features/appstore/api/use-appstore'
import { AppTags } from '@/features/appstore/ui/app-tags'
import { InstallProgress } from '@/features/appstore/ui/install-progress'
import { Expandable } from '@/shared/components/expandable'
import { useIsLightMode } from '@/app/theme'
import { cn } from '@/shared/lib/utils'
import { FormFieldLabel, FormFieldRow } from '@/shared/components/form-field'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import type { Environment } from '@/features/environments/model/environment-schema'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { FormField_Serialize } from '@/types/app-bindings'
import type { ParseKeys } from 'i18next'
import { useTranslation } from 'react-i18next'
import { CodeViewer } from '@/shared/components/code-viewer'
import { MarkdownViewer } from '@/features/appstore/ui/markdown-viewer'
import { pickAppReadme, pickAppShortDesc, pickAppTags } from '@/features/appstore/model/app-locale'

function buildDefaultContainerName(appKey: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  const shortId = Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, 6)
  return `clover-${appKey}-${shortId}`
}

const CONTAINER_NAME_FIELD: FormField_Serialize = {
  envKey: 'CONTAINER_NAME',
  default: '',
  label: {
    zh: '容器名称',
    en: 'Container name',
    ja: 'コンテナ名',
  },
  required: true,
  type: 'text',
  values: [],
  random: false,
  rule: 'containerName',
}

interface AppDetailDialogProps {
  sourceId: string
  appKey: string
  environment: Environment
  mode: 'readme' | 'install'
  onClose: () => void
}

export function AppDetailDialog({ sourceId, appKey, environment, mode, onClose }: AppDetailDialogProps) {
  const { t, i18n } = useTranslation()
  const { data: detail, error } = useAppDetail(sourceId, appKey)
  const { install, step, output } = useInstallApp(environment.id)
  const adopt = useAdoptStack(environment.id)
  const installError = install.isError ? normalizeAppError(install.error) : null
  const stackId = install.data?.id ?? installError?.params.stack_id
  const conflict = installError?.code === 'stack.files_exist' ? installError.params : null
  const busy = install.isPending || adopt.isPending
  const [, navigate] = useLocation()
  const canInstall = environment.capabilities.host_shell
  const [stackName, setStackName] = useState(() => defaultStackName(appKey))
  const [version, setVersion] = useState('')
  const versions = detail?.versions ?? []
  const selectedVersion = versions.length === 1 ? versions[0] : versions.find((item) => item.version === version)
  const [containerName] = useState(() => buildDefaultContainerName(appKey))
  const form = useForm<Record<string, string>>()
  const {
    control,
    reset,
    formState: { errors },
  } = form
  const fields = selectedVersion?.form_fields ?? []
  const containerField = fields.find((field) => field.envKey === 'CONTAINER_NAME') ?? CONTAINER_NAME_FIELD
  const versionFields = [containerField, ...fields.filter((field) => field.envKey !== 'CONTAINER_NAME')]

  const changeVersion = (next: string) => {
    const target = versions.find((item) => item.version === next)
    if (!target || target === selectedVersion) return
    setVersion(next)
    const defaults = Object.fromEntries(target.form_fields.map((field) => [field.envKey, field.default ?? '']))
    defaults.CONTAINER_NAME ||= containerName
    reset(defaults)
  }

  const handleOpenChange = (open: boolean) => {
    if (!open && !busy) onClose()
  }

  const openStack = (id: string) => navigate(environmentPath(environment.id, 'stacks', id))

  const handleInstall = (values: Record<string, string>) => {
    if (!detail || !selectedVersion || !canInstall || !validStackName(stackName) || install.isPending) return

    install.mutate({
      source_id: sourceId,
      stack_name: stackName,
      app_key: detail.key,
      version: selectedVersion.version,
      env_values: values,
    })
  }

  const submitInstallWithToast = createToastFormSubmit(form, handleInstall, t('ui.appstore.installFailed'))

  const readme = mode === 'readme' && detail ? pickAppReadme(detail, i18n.language) : ''

  const icon = mode === 'install' ? detail?.icon : null

  return (
    <StandardDialog
      open
      onOpenChange={handleOpenChange}
      title={
        icon ? (
          <span className="flex items-center gap-2">
            <img src={`data:image/png;base64,${icon}`} alt="" className="size-5 rounded" />
            {detail?.name ?? appKey}
          </span>
        ) : (
          (detail?.name ?? appKey)
        )
      }
      icon={icon ? undefined : Stone}
      widthClassName={cn('w-[640px]', mode === 'readme' && 'h-[min(80vh,640px)]')}
      disableClose={busy}
      footer={
        !detail || mode === 'readme' || !canInstall || !versions.length ? null : install.isIdle ? (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('ui.common.cancel')}
            </Button>
            <Button type="submit" form="install-app" disabled={!selectedVersion || !validStackName(stackName)}>
              {t('ui.common.install')}
            </Button>
          </div>
        ) : install.isPending ? null : (
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {t('ui.common.close')}
            </Button>
            {install.isError && !stackId && (
              <Button variant={conflict ? 'outline' : 'default'} disabled={busy} onClick={() => install.reset()}>
                {t('ui.appstore.editConfig')}
              </Button>
            )}
            {stackId && <Button onClick={() => openStack(stackId)}>{t('ui.stacks.go')}</Button>}
            {conflict && (
              <Button
                disabled={busy}
                onClick={() =>
                  adopt.mutate(
                    { project_name: stackName, working_dir: conflict.working_dir, compose_file: conflict.compose_file },
                    { onSuccess: ({ summary }) => openStack(summary.id) }
                  )
                }
              >
                {adopt.isPending && <Loader2 className="size-3.5 animate-spin" />}
                {t('ui.stacks.adopt')}
              </Button>
            )}
          </div>
        )
      }
    >
      {!detail && error ? (
        <p role="alert">{getErrorMessage(error)}</p>
      ) : !detail ? (
        <LoadingState className={mode === 'readme' ? 'absolute inset-x-0 top-11 bottom-0 h-auto' : 'min-h-32'} />
      ) : mode === 'readme' ? (
        /* Readme 浏览 */
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            {detail.icon && (
              <img
                src={`data:image/png;base64,${detail.icon}`}
                alt={detail.name}
                className="size-11 shrink-0 rounded-lg"
              />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                {pickAppShortDesc(detail, i18n.language)}
              </p>
              <AppTags tags={pickAppTags(detail, i18n.language)} />
            </div>
          </div>
          <div className="flex gap-2">
            {detail.website && (
              <a
                href={detail.website}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                <Globe className="size-3.5" />
                {t('ui.appstore.website')}
              </a>
            )}
            {detail.github && (
              <a
                href={detail.github}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor">
                  <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                </svg>
                GitHub
              </a>
            )}
          </div>
          {readme ? <MarkdownViewer content={readme} /> : null}
        </div>
      ) : !install.isIdle ? (
        <InstallProgress
          name={install.data?.name ?? stackName}
          version={install.variables.version}
          step={step}
          output={output}
          error={installError}
          success={install.isSuccess}
        />
      ) : !canInstall ? (
        <p className="text-sm text-muted-foreground">{t('ui.stacks.unsupported')}</p>
      ) : !versions.length ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {t('ui.appstore.noVersions')}
        </p>
      ) : (
        <form id="install-app" className="space-y-4" onSubmit={submitInstallWithToast}>
          <div className="grid grid-cols-2 items-start gap-4">
            <StackNameField value={stackName} onChange={setStackName} />
            <div className="grid min-w-0 gap-1.5">
              <FormFieldLabel htmlFor="template-version">{t('ui.appstore.version')}</FormFieldLabel>
              {versions.length === 1 ? (
                <Input id="template-version" className="bg-muted/40" readOnly value={versions[0].version} />
              ) : (
                <FilterSelect
                  id="template-version"
                  label={t('ui.appstore.version')}
                  size="default"
                  className="w-full min-w-0"
                  placeholder={t('ui.appstore.selectVersion')}
                  value={version}
                  onValueChange={changeVersion}
                  options={versions.map(({ version }) => ({ value: version, label: version }))}
                />
              )}
            </div>
          </div>
          {selectedVersion && (
            <div className="grid grid-cols-2 items-end gap-x-4 gap-y-3 border-t pt-4">
              {versionFields.map((field) => (
                <FormFieldInput
                  key={field.envKey}
                  field={field}
                  control={control}
                  error={errors[field.envKey]}
                  defaultValue={field.default || (field.envKey === 'CONTAINER_NAME' ? containerName : '')}
                />
              ))}
            </div>
          )}
          {selectedVersion?.compose_preview && <ComposePreview yaml={selectedVersion.compose_preview} />}
        </form>
      )}
    </StandardDialog>
  )
}

function ComposePreview({ yaml }: { yaml: string }) {
  const { t } = useTranslation()
  const light = useIsLightMode()
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-lg border">
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-colors hover:bg-muted/60"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <FileCode2 className="size-4 text-muted-foreground" />
        {t('ui.appstore.preview')}
        <ChevronDown
          className={cn('ml-auto size-4 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </button>
      <Expandable open={open}>
        <div className="overflow-hidden rounded-b-lg border-t">
          <CodeViewer
            height="230px"
            language="yaml"
            theme={light ? 'vs' : 'vs-dark'}
            value={yaml}
            options={{
              readOnly: true,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              fontSize: 12,
              renderLineHighlight: 'none',
              padding: { top: 12, bottom: 12 },
              automaticLayout: true,
            }}
          />
        </div>
      </Expandable>
    </div>
  )
}

function pickFieldLabel(field: FormField_Serialize, language: string) {
  const localized = language.startsWith('ja')
    ? field.label?.ja
    : language.startsWith('zh')
      ? field.label?.zh
      : field.label?.en
  return localized || field.label?.en || field.label?.zh || field.envKey
}

const runtimeLabels: Record<string, ParseKeys> = {
  HOST_IP: 'ui.appstore.runtimeHost',
  PANEL_APP_PORT_HTTP: 'ui.appstore.runtimeHostPort',
  APP_PORT: 'ui.appstore.runtimeAppPort',
  CODE_DIR: 'ui.appstore.runtimeDir',
  EXEC_SCRIPT: 'ui.appstore.runtimeCommand',
  CUSTOM_SCRIPT: 'ui.appstore.runtimeCustomScript',
}

function FormFieldInput({
  field,
  control,
  defaultValue,
  error,
}: {
  field: FormField_Serialize
  defaultValue: string
  control: ReturnType<typeof useForm<Record<string, string>>>['control']
  error: { message?: string } | undefined
}) {
  const { t, i18n } = useTranslation()
  const label =
    field.rule === 'runtime'
      ? t(runtimeLabels[field.envKey] ?? 'ui.appstore.runtimeVersion')
      : pickFieldLabel(field, i18n.language)
  const select = field.type === 'select' || field.values?.length > 0
  const wide = label.length > 30 || ['CODE_DIR', 'EXEC_SCRIPT', 'CUSTOM_SCRIPT'].includes(field.envKey)
  const id = `template-field-${field.envKey}`
  return (
    <FormFieldRow
      label={label}
      htmlFor={id}
      required={field.required}
      invalid={!!error}
      className={cn('min-w-0 gap-1.5 last:odd:col-span-2', wide && 'col-span-2')}
    >
      <Controller
        control={control}
        name={field.envKey}
        defaultValue={defaultValue}
        rules={field.required ? { required: t('ui.appstore.fieldRequired', { label }) } : undefined}
        render={({ field: formField }) =>
          select ? (
            <FilterSelect
              id={id}
              size="default"
              className="w-full min-w-0"
              label={label}
              value={formField.value || ''}
              onValueChange={formField.onChange}
              options={[
                { value: '', label: t('ui.common.selectPlaceholder') },
                ...field.values.filter((v) => v.value !== ''),
              ]}
            />
          ) : (
            <Input
              id={id}
              type={field.type === 'password' ? 'password' : 'text'}
              {...formField}
              aria-invalid={!!error}
              placeholder={
                field.envKey === 'CONTAINER_NAME' ? t('ui.appstore.containerNamePlaceholder') : field.default || ''
              }
            />
          )
        }
      />
    </FormFieldRow>
  )
}
