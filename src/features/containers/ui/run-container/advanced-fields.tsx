import { useWatch, useFieldArray } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import { MonoInput } from '@/shared/components'
import { Button } from '@/shared/ui/button'
import { FormSection } from '@/features/containers/ui/run-container/form-editors'
import { OptionGrid, PairFields, Toggle, type FormProps } from '@/features/containers/ui/run-container/option-fields'

export function NetworkStorageFields({ form }: FormProps) {
  const { t } = useTranslation()
  return (
    <>
      <FormSection title={t('ui.run.network')} hint={t('ui.run.onePerLine')}>
        <OptionGrid
          form={form}
          fields={[
            'domainname',
            'macAddress',
            'networkAliases',
            'dns',
            'dnsSearch',
            'dnsOptions',
            'extraHosts',
            'links',
            'exposedPorts',
          ]}
        />
      </FormSection>
      <FormSection title={t('ui.run.volumes')}>
        <OptionGrid form={form} fields={['volumeDriver', 'volumesFrom']} />
      </FormSection>
      <PairFields form={form} name="tmpfs" />
      <PairFields form={form} name="storageOpt" />
    </>
  )
}

export function HealthFields({ form }: FormProps) {
  const { t } = useTranslation()
  const disabled = useWatch({ control: form.control, name: 'noHealthcheck' })
  return (
    <>
      <FormSection title={t('ui.run.health')} action={<Toggle form={form} name="noHealthcheck" />}>
        {!disabled && (
          <OptionGrid
            form={form}
            fields={[
              'healthCmd',
              'healthInterval',
              'healthTimeout',
              'healthRetries',
              'healthStartPeriod',
              'healthStartInterval',
            ]}
          />
        )}
      </FormSection>
      <FormSection>
        <OptionGrid form={form} fields={['logDriver']} />
      </FormSection>
      <PairFields form={form} name="logOptions" />
    </>
  )
}

export function ResourceFields({ form }: FormProps) {
  const { t } = useTranslation()
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'devices' })
  const title = t('ui.run.devices')
  const deviceLabels = {
    hostPath: t('ui.run.device_hostPath'),
    containerPath: t('ui.run.device_containerPath'),
    permissions: t('ui.run.device_permissions'),
  }
  return (
    <>
      <FormSection title="CPU">
        <OptionGrid
          form={form}
          fields={[
            'cpuQuotaCores',
            'cpuShares',
            'cpusetCpus',
            'cpuPeriodUs',
            'cpuQuotaUs',
            'cpusetMems',
            'cpuRealtimePeriodUs',
            'cpuRealtimeRuntimeUs',
          ]}
        />
      </FormSection>
      <FormSection title={t('ui.run.memory')} action={<Toggle form={form} name="oomKillDisable" />}>
        <OptionGrid
          form={form}
          fields={['memoryMb', 'memoryReservationMb', 'memorySwapMb', 'memorySwappiness', 'shmSizeMb', 'oomScoreAdj']}
        />
      </FormSection>
      <FormSection title={t('ui.run.limits')}>
        <OptionGrid form={form} fields={['pidsLimit', 'blkioWeight', 'ulimits']} />
      </FormSection>
      <FormSection title={title}>
        <OptionGrid form={form} fields={['gpus', 'deviceCgroupRules']} />
        {fields.map((row, i) => {
          const deviceErr = form.formState.errors.devices?.[i]
          const deviceError =
            deviceErr?.hostPath?.message ?? deviceErr?.containerPath?.message ?? deviceErr?.permissions?.message
          return (
            <div className="space-y-1" key={row.id}>
              <div className="flex items-center gap-2">
                {(['hostPath', 'containerPath', 'permissions'] as const).map((key) => (
                  <MonoInput
                    key={key}
                    {...form.register(`devices.${i}.${key}`)}
                    className={key === 'permissions' ? 'w-20' : 'min-w-0 flex-1'}
                    aria-invalid={!!deviceErr?.[key]}
                    placeholder={deviceLabels[key]}
                  />
                ))}
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => remove(i)}
                  aria-label={t('ui.run.removeEntry', { section: title, index: String(i + 1) })}
                >
                  <Trash2 />
                </Button>
              </div>
              {deviceError && (
                <p role="alert" className="text-xs text-destructive">
                  {deviceError}
                </p>
              )}
            </div>
          )
        })}
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-fit border-dashed bg-transparent text-muted-foreground hover:text-foreground"
          onClick={() => append({ hostPath: '', containerPath: '', permissions: 'rwm' })}
        >
          <Plus />
          {t('ui.run.addEntry')}
        </Button>
      </FormSection>
    </>
  )
}
