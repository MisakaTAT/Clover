import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { ArrowUpCircle, ChevronDown, FileDiff } from 'lucide-react'
import { useAppDetail } from '@/features/appstore/api/use-appstore'
import { FormFieldInput } from '@/features/appstore/ui/app-detail-dialog'
import type { Environment } from '@/features/environments/model/environment-schema'
import { useStackDetail } from '@/features/stacks/api/use-stacks'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { DeploymentDialog } from '@/features/stacks/ui/deployment-dialog'
import { FilterSelect, LoadingState } from '@/shared/components'
import { Expandable } from '@/shared/components/expandable'
import { FormFieldRow } from '@/shared/components/form-field'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { getErrorMessage } from '@/shared/lib/errors'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import type { AppVersionInfo, InstalledAppUpdate, StackDetail, UpgradeApp } from '@/types/app-bindings'

const StackDiff = lazy(() => import('@/features/stacks/ui/stack-diff'))

interface Props {
  updates: InstalledAppUpdate[]
  environment: Environment
  onClose: () => void
}

export function AppUpgradeDialog({ updates, environment, onClose }: Props) {
  const { t } = useTranslation()
  const [instance, setInstance] = useState(updates[0])
  const [version, setVersion] = useState(instance.latest_version)
  const [request, setRequest] = useState<UpgradeApp>()
  const detail = useAppDetail(instance.source_id, instance.app_key)
  const stack = useStackDetail(environment.id, instance.stack_id)
  const operation = useStackOperation(environment.id)
  const target = detail.data?.versions.find((item) => item.version === version)
  const error = detail.error ?? stack.error
  const current = stack.data
  const meta = current?.summary.source_meta
  const matches =
    current?.summary.source_type === 'appstore' &&
    meta &&
    typeof meta === 'object' &&
    'source_id' in meta &&
    meta.source_id === instance.source_id &&
    'app_key' in meta &&
    meta.app_key === instance.app_key &&
    'version' in meta &&
    meta.version === instance.installed_version
  const disabled = operation.busy || !environment.capabilities.host_shell || !matches || !target || !!error

  function start(input: UpgradeApp) {
    if (!operation.busy && environment.capabilities.host_shell) {
      setRequest(input)
      operation.start(instance.stack_name, { kind: 'upgrade_app', input })
    }
  }

  if (operation.task) {
    return (
      <DeploymentDialog
        key={operation.task.id}
        task={operation.task}
        close={onClose}
        environment={environment.name}
        edit={() => operation.setOpen(false)}
        retry={request ? () => start(request) : undefined}
      />
    )
  }

  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      icon={ArrowUpCircle}
      title={[t('ui.appstore.upgrade'), instance.app_name].join(' ')}
      widthClassName="w-[min(900px,94vw)]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form="upgrade-app" disabled={disabled}>
            {t('ui.appstore.upgrade')}
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <FormFieldRow label={t('ui.stacks.name')} htmlFor="upgrade-stack" className="min-w-0 gap-1.5">
          <FilterSelect
            id="upgrade-stack"
            label={t('ui.stacks.name')}
            size="default"
            className="w-full min-w-0"
            value={instance.stack_id}
            disabled={updates.length === 1}
            onValueChange={(id) => {
              const next = updates.find((item) => item.stack_id === id)
              if (!next || next === instance) return
              setInstance(next)
              setVersion(next.latest_version)
              setRequest(undefined)
            }}
            options={updates.map((item) => ({
              value: item.stack_id,
              label: [item.stack_name, item.installed_version].join(' · '),
            }))}
          />
        </FormFieldRow>
        <FormFieldRow label={t('ui.appstore.targetVersion')} htmlFor="upgrade-version" className="min-w-0 gap-1.5">
          <FilterSelect
            id="upgrade-version"
            label={t('ui.appstore.targetVersion')}
            size="default"
            className="w-full min-w-0"
            value={version}
            disabled={instance.available_versions.length === 1}
            onValueChange={(value) => {
              setVersion(value)
              setRequest(undefined)
            }}
            options={instance.available_versions.map((value) => ({ value, label: value }))}
          />
        </FormFieldRow>
      </div>
      {error ? (
        <p role="alert" className="mt-4 text-sm">
          {getErrorMessage(error)}
        </p>
      ) : !current || !detail.data ? (
        <LoadingState className="min-h-32" />
      ) : !matches || !target ? (
        <p role="alert" className="mt-4 text-sm">
          {t('ui.appstore.installationChanged')}
        </p>
      ) : (
        <UpgradeForm
          key={instance.stack_id}
          stack={current}
          target={target}
          installed={instance.installed_version}
          draft={request?.env_values}
          submit={(env_values) => {
            if (!disabled) start({ stack_id: instance.stack_id, version, env_values })
          }}
        />
      )}
    </StandardDialog>
  )
}

function UpgradeForm({
  stack,
  target,
  installed,
  draft,
  submit,
}: {
  stack: StackDetail
  target: AppVersionInfo
  installed: string
  draft?: Record<string, string>
  submit: (values: Record<string, string>) => void
}) {
  const { t } = useTranslation()
  const [compare, setCompare] = useState(false)
  const defaultValues = useMemo(() => {
    const existing = new Map(stack.env_vars.map(({ key, value }) => [key, value]))
    const defaults: Record<string, string> = {}
    for (const field of target.form_fields) {
      const value = existing.get(field.envKey)
      // Runtime templates interpolate the image tag through a generated version field.
      const followsTemplate = field.rule === 'runtime' && field.envKey.endsWith('_VERSION') && value === installed
      // FormFieldInput generates a value on first mount for random fields without a default.
      if (value === undefined && field.random && !field.default) continue
      defaults[field.envKey] = followsTemplate ? target.version : (value ?? field.default ?? '')
    }
    return defaults
  }, [stack.env_vars, installed, target])
  const form = useForm<Record<string, string>>({ defaultValues: draft ?? defaultValues, shouldUnregister: true })
  const previousVersion = useRef(target.version)
  const { getFieldState, resetField } = form
  useLayoutEffect(() => {
    if (target.version === previousVersion.current) return
    previousVersion.current = target.version
    for (const [name, defaultValue] of Object.entries(defaultValues)) {
      if (!getFieldState(name).isDirty) resetField(name, { defaultValue })
    }
  }, [defaultValues, getFieldState, resetField, target.version])
  return (
    <form id="upgrade-app" className="mt-4 space-y-4" onSubmit={createToastFormSubmit(form, submit)}>
      {target.form_fields.length > 0 && (
        <div className="grid grid-cols-2 items-end gap-x-4 gap-y-3 border-t pt-4">
          {target.form_fields.map((field) => (
            <FormFieldInput
              key={field.envKey}
              field={field}
              defaultValue={defaultValues[field.envKey] ?? ''}
              control={form.control}
              error={form.formState.errors[field.envKey]}
            />
          ))}
        </div>
      )}
      <div className="overflow-hidden rounded-lg border">
        <button
          type="button"
          aria-expanded={compare}
          onClick={() => setCompare(!compare)}
          className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium hover:bg-muted/60 aria-expanded:border-b"
        >
          <FileDiff className="size-4 text-muted-foreground" />
          {t('ui.appstore.compareCompose')}
          <span className="text-muted-foreground">
            {installed} → {target.version}
          </span>
          <ChevronDown className={compare ? 'ml-auto size-4 rotate-180' : 'ml-auto size-4'} />
        </button>
        <Expandable open={compare}>
          <div className="h-[min(42vh,380px)]">
            <Suspense fallback={<LoadingState />}>
              <StackDiff language="yaml" original={stack.compose_yaml} modified={target.compose_preview} />
            </Suspense>
          </div>
        </Expandable>
      </div>
    </form>
  )
}
