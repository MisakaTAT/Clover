import { Controller, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'

import { SectionHint, CheckRow, FormSection, StackField } from '@/features/containers/ui/run-container/form-editors'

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
  const { control, setValue } = form
  const restartPolicy = useWatch({ control, name: 'restartPolicy' })

  return (
    <>
      {/* 资源限制 */}
      <FormSection title={t('ui.run.resourcesTitle')} hint={t('ui.run.resourcesHint')}>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setValue('cpuQuotaCores', '0.5')}>
            {t('ui.run.halfCore')}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setValue('cpuQuotaCores', '1')}>
            {t('ui.run.oneCore')}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setValue('memoryMb', '512')}>
            512 MB
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setValue('memoryMb', '1024')}>
            1 GB
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Controller
            control={control}
            name="cpuShares"
            render={({ field, fieldState }) => (
              <StackField label={t('ui.run.cpuShares')} htmlFor="run-cpu-shares" invalid={fieldState.invalid}>
                <Input
                  id="run-cpu-shares"
                  type="number"
                  min={0}
                  {...field}
                  placeholder={t('ui.run.cpuSharesPlaceholder')}
                  aria-invalid={fieldState.invalid}
                />
              </StackField>
            )}
          />
          <Controller
            control={control}
            name="cpuQuotaCores"
            render={({ field, fieldState }) => (
              <StackField label={t('ui.run.cpuQuota')} htmlFor="run-cpu-quota" invalid={fieldState.invalid}>
                <Input
                  id="run-cpu-quota"
                  type="number"
                  min={0}
                  step="0.1"
                  {...field}
                  placeholder={t('ui.run.noLimitPlaceholder')}
                  aria-invalid={fieldState.invalid}
                />
              </StackField>
            )}
          />
          <Controller
            control={control}
            name="memoryMb"
            render={({ field, fieldState }) => (
              <StackField label={t('ui.run.memoryLimit')} htmlFor="run-mem" invalid={fieldState.invalid}>
                <Input
                  id="run-mem"
                  type="number"
                  min={0}
                  {...field}
                  placeholder={t('ui.run.noLimitPlaceholder')}
                  aria-invalid={fieldState.invalid}
                />
              </StackField>
            )}
          />
        </div>
      </FormSection>

      {/* 其它选项 */}
      <FormSection title={t('ui.run.otherTitle')}>
        <Controller
          control={control}
          name="autoRemove"
          render={({ field }) => (
            <CheckRow checked={field.value} onCheckedChange={field.onChange}>
              {t('ui.run.autoRemove')}
            </CheckRow>
          )}
        />
        <SectionHint className="pl-6">{t('ui.run.autoRemoveHint')}</SectionHint>
        <Controller
          control={control}
          name="privileged"
          render={({ field }) => (
            <CheckRow checked={field.value} onCheckedChange={field.onChange}>
              {t('ui.run.privileged')}
            </CheckRow>
          )}
        />
        <SectionHint className="pl-6">{t('ui.run.privilegedHint')}</SectionHint>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <Controller
            control={control}
            name="tty"
            render={({ field }) => (
              <CheckRow checked={field.value} onCheckedChange={field.onChange}>
                {t('ui.run.tty')}
              </CheckRow>
            )}
          />
          <Controller
            control={control}
            name="openStdin"
            render={({ field }) => (
              <CheckRow checked={field.value} onCheckedChange={field.onChange}>
                {t('ui.run.stdin')}
              </CheckRow>
            )}
          />
        </div>
        <SectionHint className="pl-6">{t('ui.run.ttyHint')}</SectionHint>
      </FormSection>

      {/* 重启策略 */}
      <FormSection
        title={t('ui.run.restartTitle')}
        hint={
          restartPolicy === 'no'
            ? t('ui.run.restartNoHint')
            : restartPolicy === 'always'
              ? t('ui.run.restartAlwaysHint')
              : restartPolicy === 'unless-stopped'
                ? t('ui.run.restartUnlessStoppedHint')
                : t('ui.run.restartOnFailureHint')
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Controller
            control={control}
            name="restartPolicy"
            render={({ field, fieldState }) => (
              <StackField label={t('ui.run.policy')} invalid={fieldState.invalid}>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-invalid={fieldState.invalid} className="w-full">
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
              </StackField>
            )}
          />
          {restartPolicy === 'on-failure' ? (
            <Controller
              control={control}
              name="restartMaxRetry"
              render={({ field, fieldState }) => (
                <StackField label={t('ui.run.maxRetry')} htmlFor="run-restart-max" invalid={fieldState.invalid}>
                  <Input id="run-restart-max" type="number" min={0} {...field} aria-invalid={fieldState.invalid} />
                </StackField>
              )}
            />
          ) : null}
        </div>
      </FormSection>
    </>
  )
}
