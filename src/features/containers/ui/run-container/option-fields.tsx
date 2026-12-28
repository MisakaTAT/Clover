import { isSensitive } from '@/features/containers/lib/container-workbench'
import { MonoInput, MonoTextarea } from '@/shared/components'
import { FormFieldRow } from '@/shared/components/form-field'
import { PasswordInput } from '@/shared/components/password-input'
import { Controller, useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { CheckRow, KeyValueEditor } from '@/features/containers/ui/run-container/form-editors'

export type FormProps = { form: UseFormReturn<RunContainerFormValues> }
const optionsByName = {
  user: ['ui.run.user', '1000:1000'],
  workingDir: ['ui.run.workingDir', '/app'],
  hostname: ['ui.run.hostname', 'web'],
  stopSignal: ['ui.run.stopSignal', 'SIGTERM'],
  stopTimeout: ['ui.run.stopTimeout', '10'],
  attach: ['ui.run.attach', 'stdout'],
  domainname: ['ui.run.domainname', 'example.org'],
  macAddress: ['ui.run.macAddress', '02:42:ac:11:00:02'],
  networkAliases: ['ui.run.networkAliases', 'web'],
  dns: ['ui.run.dns', '1.1.1.1'],
  dnsOptions: ['ui.run.dnsOptions', 'ndots:1'],
  dnsSearch: ['ui.run.dnsSearch', 'example.org'],
  extraHosts: ['ui.run.extraHosts', 'host.docker.internal:host-gateway'],
  links: ['ui.run.links', 'db:database'],
  exposedPorts: ['ui.run.exposedPorts', '8080/tcp'],
  volumeDriver: ['ui.run.volumeDriver', 'local'],
  volumesFrom: ['ui.run.volumesFrom', 'data:ro'],
  cpuQuotaCores: ['ui.run.cpuQuotaCores', '0.5'],
  cpuShares: ['ui.run.cpuShares', '1024'],
  cpusetCpus: ['ui.run.cpusetCpus', '0-3,6'],
  cpusetMems: ['ui.run.cpusetMems', '0,1'],
  cpuPeriodUs: ['ui.run.cpuPeriodUs', '100000'],
  cpuQuotaUs: ['ui.run.cpuQuotaUs', '50000'],
  cpuRealtimePeriodUs: ['ui.run.cpuRealtimePeriodUs', '1000000'],
  cpuRealtimeRuntimeUs: ['ui.run.cpuRealtimeRuntimeUs', '950000'],
  memoryMb: ['ui.run.memoryMb', '512'],
  memoryReservationMb: ['ui.run.memoryReservationMb', '256'],
  memorySwapMb: ['ui.run.memorySwapMb', '1024'],
  memorySwappiness: ['ui.run.memorySwappiness', '0-100'],
  shmSizeMb: ['ui.run.shmSizeMb', '64'],
  pidsLimit: ['ui.run.pidsLimit', '256'],
  blkioWeight: ['ui.run.blkioWeight', '10-1000'],
  oomScoreAdj: ['ui.run.oomScoreAdj', '-1000 - 1000'],
  ulimits: ['ui.run.ulimits', 'nofile=1024:2048'],
  gpus: ['ui.run.gpus', 'all'],
  deviceCgroupRules: ['ui.run.deviceCgroupRules', 'c 10:200 rwm'],
  capAdd: ['ui.run.capAdd', 'NET_BIND_SERVICE'],
  capDrop: ['ui.run.capDrop', 'ALL'],
  securityOpt: ['ui.run.securityOpt', 'no-new-privileges'],
  groupAdd: ['ui.run.groupAdd', '1000'],
  runtime: ['ui.run.runtime', 'runc'],
  isolation: ['ui.run.isolation', 'default'],
  pidMode: ['ui.run.pidMode', 'host'],
  ipcMode: ['ui.run.ipcMode', 'private'],
  usernsMode: ['ui.run.usernsMode', 'host'],
  cgroupnsMode: ['ui.run.cgroupnsMode', 'private'],
  utsMode: ['ui.run.utsMode', 'host'],
  cgroupParent: ['ui.run.cgroupParent', '/workloads'],
  healthCmd: ['ui.run.healthCmd', 'curl -f http://localhost/health'],
  healthInterval: ['ui.run.healthInterval', '30s'],
  healthTimeout: ['ui.run.healthTimeout', '5s'],
  healthRetries: ['ui.run.healthRetries', '3'],
  healthStartPeriod: ['ui.run.healthStartPeriod', '10s'],
  healthStartInterval: ['ui.run.healthStartInterval', '5s'],
  logDriver: ['ui.run.logDriver', 'json-file'],
} as const satisfies Partial<Record<keyof RunContainerFormValues, readonly [string, string]>>
type Option = keyof typeof optionsByName
const choices: Partial<Record<Option, string[]>> = {
  cgroupnsMode: ['host', 'private'],
  isolation: ['default', 'process', 'hyperv'],
  usernsMode: ['host'],
  utsMode: ['host'],
}
export function OptionGrid({ form, fields }: FormProps & { fields: Option[] }) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-3 @md:grid-cols-2 @3xl:grid-cols-3">
      {fields.map((name) => (
        <Controller
          key={name}
          control={form.control}
          name={name}
          render={({ field, fieldState }) => {
            const id = 'run-' + name
            const errorId = id + '-error'
            const error = fieldState.error?.message
            const [labelKey, placeholder] = optionsByName[name]
            const options = choices[name]
            const props = {
              id,
              'aria-invalid': fieldState.invalid,
              'aria-describedby': error ? errorId : undefined,
            }
            return (
              <div className={name === 'healthCmd' ? 'col-span-full' : 'min-w-0'}>
                <FormFieldRow
                  className="min-w-0 gap-1.5"
                  htmlFor={id}
                  label={t(labelKey)}
                  invalid={fieldState.invalid}
                  error={error}
                  errorId={errorId}
                >
                  {Array.isArray(field.value) ? (
                    <MonoTextarea
                      {...field}
                      {...props}
                      placeholder={placeholder}
                      rows={1}
                      className="min-h-8 resize-y py-1.5"
                      title={t('ui.run.onePerLine')}
                      value={field.value.join('\n')}
                      onChange={(e) => field.onChange(e.target.value ? e.target.value.split('\n') : [])}
                    />
                  ) : options ? (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id={id} className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue>{field.value || t('ui.run.inherit')}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">{t('ui.run.inherit')}</SelectItem>
                        {options.map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <MonoInput {...field} {...props} placeholder={placeholder} value={field.value} autoComplete="off" />
                  )}
                </FormFieldRow>
              </div>
            )
          }}
        />
      ))}
    </div>
  )
}

const toggleLabels = {
  noHealthcheck: 'ui.run.noHealthcheck',
  readOnly: 'ui.run.readOnlyRoot',
  privileged: 'ui.run.privileged',
  init: 'ui.run.init',
  tty: 'ui.run.tty',
  openStdin: 'ui.run.openStdin',
  oomKillDisable: 'ui.run.oomKillDisable',
} as const
export function Toggle({ form, name }: FormProps & { name: keyof typeof toggleLabels }) {
  const { t } = useTranslation()
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <CheckRow checked={field.value} onCheckedChange={field.onChange}>
          {t(toggleLabels[name])}
        </CheckRow>
      )}
    />
  )
}
const pairs = {
  envEntries: ['ui.run.envTitle', 'TZ', 'Asia/Shanghai'],
  labelEntries: ['ui.run.labelsTitle', 'app', 'clover'],
  sysctls: ['ui.run.sysctls', 'net.core.somaxconn', '1024'],
  storageOpt: ['ui.run.storageOpt', 'size', '20G'],
  logOptions: ['ui.run.logOptions', 'max-size', '10m'],
  tmpfs: ['ui.run.tmpfs', '/run', 'size=64m,mode=1777'],
} as const
export function PairFields({
  form,
  name,
  maskSensitive,
}: FormProps & { name: keyof typeof pairs; maskSensitive?: boolean }) {
  const { t } = useTranslation()
  const { fields, append, remove } = useFieldArray({ control: form.control, name })
  const rows = useWatch({ control: form.control, name, disabled: !maskSensitive })
  const errors = form.formState.errors[name]
  return (
    <KeyValueEditor
      title={t(pairs[name][0])}
      fields={fields}
      invalid={!!errors}
      getRowError={(index) => errors?.[index]?.key?.message ?? errors?.[index]?.value?.message}
      onAdd={() => append({ key: '', value: '' })}
      onRemove={remove}
      renderKeyInput={(index) => (
        <MonoInput
          {...form.register(`${name}.${index}.key`)}
          placeholder={pairs[name][1]}
          aria-invalid={!!errors?.[index]?.key}
        />
      )}
      renderValueInput={(index) => {
        const props = {
          ...form.register(`${name}.${index}.value`),
          autoComplete: 'off',
          placeholder: pairs[name][2],
        }
        return maskSensitive && rows[index] && isSensitive(rows[index].key) ? (
          <PasswordInput {...props} revealLabel="value" />
        ) : (
          <MonoInput {...props} />
        )
      }}
    />
  )
}
