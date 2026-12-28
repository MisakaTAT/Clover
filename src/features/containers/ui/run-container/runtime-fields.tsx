import { FieldDescription } from '@/shared/ui/field'
import { RotateCw } from 'lucide-react'
import { Controller, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { OptionGrid, Toggle, PairFields } from '@/features/containers/ui/run-container/option-fields'
import { Input } from '@/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'

import { CheckRow, FormSection, SettingRow } from '@/features/containers/ui/run-container/form-editors'

const RESTART_OPTIONS = [
  { value: 'no', labelKey: 'ui.run.policyNo' },
  { value: 'always', labelKey: 'ui.run.policyAlways' },
  { value: 'unless-stopped', labelKey: 'ui.run.policyUnlessStopped' },
  { value: 'on-failure', labelKey: 'ui.run.policyOnFailure' },
] as const

function getRestartPolicyLabel(t: TFunction, value: RunContainerFormValues['restartPolicy']) {
  const option = RESTART_OPTIONS.find((o) => o.value === value)
  return option ? t(option.labelKey) : value
}

export function RuntimeFields({ form }: { form: UseFormReturn<RunContainerFormValues> }) {
  const { t } = useTranslation()
  const privileged = useWatch({ control: form.control, name: 'privileged' })
  return (
    <>
      <FormSection title={t('ui.run.permissions')}>
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <Toggle form={form} name="readOnly" />
          <Toggle form={form} name="privileged" />
        </div>
        {privileged && (
          <FieldDescription className="text-xs leading-relaxed text-amber-600 dark:text-amber-400">
            {t('ui.run.privilegedHint')}
          </FieldDescription>
        )}
        <OptionGrid form={form} fields={['capAdd', 'capDrop', 'securityOpt', 'groupAdd', 'runtime', 'isolation']} />
      </FormSection>
      <FormSection title={t('ui.run.namespaces')}>
        <OptionGrid
          form={form}
          fields={['pidMode', 'ipcMode', 'usernsMode', 'cgroupnsMode', 'utsMode', 'cgroupParent']}
        />
      </FormSection>
      <PairFields form={form} name="sysctls" />
    </>
  )
}

export function RestartFields({ form }: { form: UseFormReturn<RunContainerFormValues> }) {
  const { t } = useTranslation()
  const {
    control,
    formState: { errors },
  } = form
  const restartPolicy = useWatch({ control, name: 'restartPolicy' })
  const remove = useWatch({ control, name: 'autoRemove' })
  const restartError = errors.restartPolicy?.message ?? errors.restartMaxRetry?.message
  return (
    <SettingRow label={t('ui.run.restartTitle')} icon={RotateCw} htmlFor="run-restart">
      <div className="grid items-center gap-2 @lg:grid-cols-[minmax(0,1fr)_12rem]">
        <div className="flex flex-wrap gap-2">
          <Controller
            control={control}
            name="restartPolicy"
            render={({ field, fieldState }) => (
              <Select disabled={remove} value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="run-restart" aria-invalid={fieldState.invalid} className="min-w-0 flex-[2_1_10rem]">
                  <SelectValue>
                    {(value) => getRestartPolicyLabel(t, value as RunContainerFormValues['restartPolicy'])}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  {RESTART_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {t(o.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {restartPolicy === 'on-failure' ? (
            <Controller
              control={control}
              name="restartMaxRetry"
              render={({ field, fieldState }) => (
                <Input
                  id="run-restart-max"
                  className="min-w-24 flex-1 tabular-nums"
                  type="number"
                  min={0}
                  {...field}
                  aria-label={t('ui.run.maxRetry')}
                  title={t('ui.run.maxRetry')}
                  placeholder={t('ui.run.maxRetry')}
                  aria-invalid={fieldState.invalid}
                />
              )}
            />
          ) : null}
        </div>
        <CheckRow
          checked={remove}
          onCheckedChange={(checked) => {
            form.setValue('autoRemove', checked, { shouldDirty: true })
            if (checked) form.setValue('restartPolicy', 'no', { shouldDirty: true, shouldValidate: true })
          }}
        >
          {t('ui.run.autoRemove')}
        </CheckRow>
      </div>
      {restartError && (
        <p role="alert" className="text-xs text-destructive">
          {restartError}
        </p>
      )}
    </SettingRow>
  )
}
