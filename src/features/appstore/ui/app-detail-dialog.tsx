import { siGithub } from 'simple-icons'
import { FieldLabel } from '@/shared/ui/field'
import { LoadingState, FilterSelect } from '@/shared/components'
import { useState } from 'react'

import { defaultStackName, validStackName } from '@/features/stacks/model/env-vars'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { StackNameField } from '@/features/stacks/ui/stack-editors'
import { getErrorMessage } from '@/shared/lib/errors'
import { Controller, useForm } from 'react-hook-form'
import { BookOpen, ChevronDown, Eye, EyeOff, FileCode2, Globe, RefreshCw, Stone } from 'lucide-react'
import { useAppDetail } from '@/features/appstore/api/use-appstore'
import { AppTags } from '@/features/appstore/ui/app-tags'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import { Expandable } from '@/shared/components/expandable'
import { cn } from '@/shared/lib/utils'
import { FormFieldRow } from '@/shared/components/form-field'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import type { Environment } from '@/features/environments/model/environment-schema'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { FormField } from '@/types/app-bindings'
import type { ParseKeys } from 'i18next'
import { useTranslation } from 'react-i18next'
import { CodeViewer } from '@/shared/components/code-viewer'
import { MarkdownViewer } from '@/shared/components/markdown-viewer'
import { pickFieldLabel, pickAppReadme, pickAppShortDesc, pickAppTags } from '@/features/appstore/model/app-locale'

function randomFieldValue() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const limit = 256 - (256 % alphabet.length)
  let value = ''
  while (value.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16 - value.length))) {
      if (byte < limit) value += alphabet[byte % alphabet.length]
    }
  }
  return value
}

function buildDefaultContainerName(appKey: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  const shortId = Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, 6)
  return `clover-${appKey}-${shortId}`
}

const CONTAINER_NAME_FIELD: FormField = {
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
  const operation = useStackOperation(environment.id)
  const [resume] = useState(() => {
    const d = operation.current?.deployment
    return mode === 'install' && operation.busy && d?.template?.source === sourceId && d.template.key === appKey
      ? operation.current?.id
      : undefined
  })
  const task = operation.task ?? (resume === operation.current?.id ? operation.current : undefined)
  const busy = operation.busy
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
    const defaults = Object.fromEntries(
      target.form_fields.map((field) => [field.envKey, field.default || (field.random ? randomFieldValue() : '')])
    )
    defaults.CONTAINER_NAME ||= containerName
    reset(defaults)
  }

  const handleInstall = (values: Record<string, string>) => {
    if (!detail || !selectedVersion || !canInstall || !validStackName(stackName) || busy) return

    operation.start(stackName, {
      kind: 'install',
      input: {
        source_id: sourceId,
        stack_name: stackName,
        app_key: detail.key,
        version: selectedVersion.version,
        env_values: values,
      },
    })
  }

  const submitInstallWithToast = createToastFormSubmit(form, handleInstall, t('ui.appstore.installFailed'))

  const readme = mode === 'readme' && detail ? pickAppReadme(detail, i18n.language) : ''

  const icon = mode === 'install' ? detail?.icon : null

  if (task)
    return (
      <DeploymentDialog
        key={task.id}
        task={task}
        environment={environment.name}
        close={onClose}
        select={operation.select}
        edit={resume ? undefined : () => operation.setOpen(false)}
      />
    )
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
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
      footer={
        !detail || mode === 'readme' || !canInstall || !versions.length ? null : (
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('ui.common.cancel')}
            </Button>
            <Button type="submit" form="install-app" disabled={busy || !selectedVersion || !validStackName(stackName)}>
              {t('ui.common.install')}
            </Button>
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
          <div className="flex flex-wrap gap-2">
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
            {detail.document?.trim() && (
              <a
                href={detail.document.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                <BookOpen className="size-3.5" />
                {t('ui.appstore.document')}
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
                  <path d={siGithub.path} />
                </svg>
                GitHub
              </a>
            )}
          </div>
          {readme ? <MarkdownViewer content={readme} /> : null}
        </div>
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
              <FieldLabel htmlFor="template-version">{t('ui.appstore.version')}</FieldLabel>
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
                  defaultValue={
                    field.default || (field.envKey === 'CONTAINER_NAME' && !field.random ? containerName : '')
                  }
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
            value={yaml}
            options={{
              readOnly: true,
              wordWrap: 'on',
              fontSize: 12,
              renderLineHighlight: 'none',
              padding: { top: 12, bottom: 12 },
            }}
          />
        </div>
      </Expandable>
    </div>
  )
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
  field: FormField
  defaultValue: string
  control: ReturnType<typeof useForm<Record<string, string>>>['control']
  error: { message?: string } | undefined
}) {
  const { t, i18n } = useTranslation()
  const label =
    field.rule === 'runtime'
      ? t(runtimeLabels[field.envKey] ?? 'ui.appstore.runtimeVersion')
      : pickFieldLabel(field, i18n.language)
  const [initialValue] = useState(() => defaultValue || (field.random ? randomFieldValue() : ''))
  const [revealed, setRevealed] = useState(false)
  const isPassword = field.type === 'password'
  const options = field.random || isPassword ? [] : (field.values ?? []).filter(({ value }) => value.trim() !== '')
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
        defaultValue={initialValue}
        rules={field.required ? { required: t('ui.appstore.fieldRequired', { label }) } : undefined}
        render={({ field: formField }) =>
          options.length > 0 ? (
            <FilterSelect
              id={id}
              size="default"
              className="w-full min-w-0"
              label={label}
              value={formField.value || ''}
              onValueChange={formField.onChange}
              options={[{ value: '', label: t('ui.common.selectPlaceholder') }, ...options]}
            />
          ) : (
            <div className="relative min-w-0">
              <Input
                id={id}
                type={isPassword && !revealed ? 'password' : 'text'}
                {...formField}
                aria-invalid={!!error}
                className={cn(isPassword && field.random ? 'pr-15' : (isPassword || field.random) && 'pr-8')}
                placeholder={
                  field.envKey === 'CONTAINER_NAME'
                    ? t('ui.appstore.containerNamePlaceholder')
                    : isPassword
                      ? label
                      : field.default?.trim() || label
                }
              />
              {(isPassword || field.random) && (
                <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5">
                  {isPassword && (
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="text-muted-foreground hover:text-foreground"
                      title={t(revealed ? 'ui.stacks.hide' : 'ui.stacks.show')}
                      aria-label={t(revealed ? 'ui.stacks.hide' : 'ui.stacks.show')}
                      aria-pressed={revealed}
                      onClick={() => setRevealed((v) => !v)}
                    >
                      {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </Button>
                  )}
                  {field.random && (
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="text-muted-foreground hover:text-foreground"
                      title={t('ui.appstore.regenerate')}
                      aria-label={t('ui.appstore.regenerate')}
                      onClick={() => formField.onChange(randomFieldValue())}
                    >
                      <RefreshCw className="size-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </div>
          )
        }
      />
    </FormFieldRow>
  )
}
