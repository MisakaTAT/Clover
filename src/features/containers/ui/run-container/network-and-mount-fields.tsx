import { FormFieldRow } from '@/shared/components/form-field'
import { LoadingState, MonoInput } from '@/shared/components'
import type { Network } from '@/types/app-bindings'
import { Controller, useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { ArrowRight, ArrowLeftRight, HardDrive, Plus, Trash2 } from 'lucide-react'
import { NetworkIcon } from '@/shared/lib/resource-icons'
import { Button } from '@/shared/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'

import { type RunContainerFormValues, isCustomNetwork } from '@/features/containers/model/run-container-schema'
import { CheckRow, SettingRow } from '@/features/containers/ui/run-container/form-editors'

const BUILT_IN_NETWORKS = new Set(['bridge', 'host', 'none', 'default'])

function emptyPort(): RunContainerFormValues['ports'][number] {
  return { hostIp: '', containerPort: 80, hostPort: null, protocol: 'tcp' }
}

function emptyVolume(): RunContainerFormValues['volumes'][number] {
  return { hostPath: '', containerPath: '', options: '', readOnly: false }
}

export function NetworkAndMountFields({
  form,
  networks,
  networksLoading,
  networksError,
}: {
  form: UseFormReturn<RunContainerFormValues>
  networks: Network[]
  networksLoading: boolean
  networksError?: boolean
}) {
  const { t } = useTranslation()
  const {
    control,
    formState: { errors },
  } = form
  const network = useWatch({ control, name: 'network' })
  const custom = isCustomNetwork(network)
  const [ip4, ip6] = useWatch({ control, name: ['ipv4Address', 'ipv6Address'] })
  const { fields: portFields, append: appendPort, remove: removePort } = useFieldArray({ control, name: 'ports' })
  const {
    fields: volumeFields,
    append: appendVolume,
    remove: removeVolume,
  } = useFieldArray({ control, name: 'volumes' })

  return (
    <div className="space-y-4 border-t py-5">
      <SettingRow label={t('ui.run.network')} icon={NetworkIcon} htmlFor="run-network">
        <div className="grid items-center gap-2 @lg:grid-cols-[minmax(0,1fr)_12rem]">
          <Controller
            control={control}
            name="network"
            render={({ field, fieldState }) => (
              <Select value={field.value.trim() || 'bridge'} onValueChange={field.onChange} disabled={networksLoading}>
                <SelectTrigger
                  id="run-network"
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                  aria-busy={networksLoading}
                >
                  {networksLoading ? (
                    <LoadingState compact label={t('ui.run.networkLoading')} />
                  ) : (
                    <SelectValue className="min-w-0" placeholder={t('ui.run.selectNetwork')}>
                      <span className="truncate">{field.value}</span>
                    </SelectValue>
                  )}
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem value="default">default</SelectItem>
                  <SelectItem value="bridge">bridge</SelectItem>
                  <SelectItem value="host">host</SelectItem>
                  <SelectItem value="none">none</SelectItem>
                  {networks
                    .filter((n) => !BUILT_IN_NETWORKS.has(n.name.toLowerCase()))
                    .map((n) => (
                      <SelectItem key={n.id} value={n.name}>
                        {n.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
          />
          <Controller
            control={control}
            name="publishAllPorts"
            render={({ field }) => (
              <CheckRow checked={field.value} onCheckedChange={field.onChange}>
                {t('ui.run.portModePublishAll')}
              </CheckRow>
            )}
          />
        </div>
        {errors.network?.message && (
          <p id="run-network-error" role="alert" className="text-xs text-destructive">
            {errors.network.message}
          </p>
        )}
        {networksError && <p className="text-xs text-destructive">{t('ui.run.loadNetworksFailed')}</p>}
        {(custom || ip4 || ip6) && (
          <div className="grid grid-cols-2 items-start gap-4">
            <Controller
              control={control}
              name="ipv4Address"
              render={({ field, fieldState }) => (
                <FormFieldRow
                  className="min-w-0 gap-1.5"
                  label="IPv4"
                  htmlFor="run-ctr-ipv4"
                  invalid={fieldState.invalid}
                  error={fieldState.error?.message}
                  errorId="run-ctr-ipv4-error"
                >
                  <MonoInput
                    id="run-ctr-ipv4"
                    {...field}
                    placeholder={t('ui.run.autoAssign')}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={fieldState.error?.message ? 'run-ctr-ipv4-error' : undefined}
                  />
                </FormFieldRow>
              )}
            />
            <Controller
              control={control}
              name="ipv6Address"
              render={({ field, fieldState }) => (
                <FormFieldRow
                  className="min-w-0 gap-1.5"
                  label="IPv6"
                  htmlFor="run-ctr-ipv6"
                  invalid={fieldState.invalid}
                  error={fieldState.error?.message}
                  errorId="run-ctr-ipv6-error"
                >
                  <MonoInput
                    id="run-ctr-ipv6"
                    {...field}
                    placeholder={t('ui.run.autoAssign')}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={fieldState.error?.message ? 'run-ctr-ipv6-error' : undefined}
                  />
                </FormFieldRow>
              )}
            />
          </div>
        )}
        {custom && <p className="text-xs text-muted-foreground">{t('ui.run.networkCustomHint')}</p>}
      </SettingRow>
      <SettingRow label={t('ui.run.ports')} icon={ArrowLeftRight}>
        {portFields.length > 0 && (
          <div className="space-y-2">
            <div className="mr-10 hidden grid-cols-[1.2fr_1fr_1rem_1fr_5.25rem] gap-2 text-xs text-muted-foreground @xl:grid">
              <span>{t('ui.workbench.hostIp')}</span>
              <span>{t('ui.run.hostPortLabel')}</span>
              <span />
              <span>{t('ui.run.containerPortLabel')}</span>
              <span>{t('ui.run.protocol')}</span>
            </div>
            {portFields.map((row, i) => {
              const portErr = errors.ports?.[i]
              const portError =
                portErr?.hostIp?.message ?? portErr?.hostPort?.message ?? portErr?.containerPort?.message
              return (
                <div key={row.id} className="space-y-1">
                  <div className="flex flex-row items-center gap-2">
                    <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 @xl:grid-cols-[1.2fr_1fr_1rem_1fr_5.25rem]">
                      <Controller
                        control={control}
                        name={`ports.${i}.hostIp`}
                        render={({ field, fieldState }) => (
                          <MonoInput
                            {...field}
                            aria-invalid={fieldState.invalid}
                            aria-label={t('ui.workbench.hostIp')}
                            placeholder="0.0.0.0"
                          />
                        )}
                      />
                      <Controller
                        control={control}
                        name={`ports.${i}.hostPort`}
                        render={({ field, fieldState }) => (
                          <MonoInput
                            {...field}
                            type="number"
                            min={0}
                            max={65535}
                            className="tabular-nums"
                            aria-label={t('ui.run.hostPortLabel')}
                            placeholder={t('ui.run.hostPortPlaceholder')}
                            value={field.value == null || field.value === 0 ? '' : field.value}
                            onChange={(e) => {
                              const t = e.target.value
                              if (t === '') {
                                field.onChange(null)
                                return
                              }
                              const n = Number(t)
                              field.onChange(Number.isFinite(n) ? n : null)
                            }}
                            aria-invalid={fieldState.invalid}
                          />
                        )}
                      />
                      <ArrowRight aria-hidden className="hidden size-4 self-center text-muted-foreground @xl:block" />
                      <Controller
                        control={control}
                        name={`ports.${i}.containerPort`}
                        render={({ field, fieldState }) => (
                          <MonoInput
                            {...field}
                            type="number"
                            min={1}
                            max={65535}
                            className="tabular-nums"
                            aria-label={t('ui.run.containerPortLabel')}
                            placeholder={t('ui.run.containerPortPlaceholder')}
                            value={field.value || ''}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              field.onChange(Number.isFinite(v) ? v : 0)
                            }}
                            aria-invalid={fieldState.invalid}
                          />
                        )}
                      />
                      <Controller
                        control={control}
                        name={`ports.${i}.protocol`}
                        render={({ field, fieldState }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger
                              aria-label={t('ui.run.protocol')}
                              aria-invalid={fieldState.invalid}
                              className="w-full min-w-0"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="start">
                              <SelectItem value="tcp">tcp</SelectItem>
                              <SelectItem value="udp">udp</SelectItem>
                              <SelectItem value="sctp">sctp</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={t('ui.run.removeEntry', { section: t('ui.run.ports'), index: String(i + 1) })}
                      onClick={() => removePort(i)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  {portError && (
                    <p role="alert" className="text-xs text-destructive">
                      {portError}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 border-dashed bg-transparent px-3 text-muted-foreground hover:text-foreground"
          onClick={() => appendPort(emptyPort())}
        >
          <Plus className="size-3" />
          {t('ui.run.addPortMapping')}
        </Button>
      </SettingRow>
      <SettingRow label={t('ui.run.volumes')} icon={HardDrive}>
        {volumeFields.length > 0 && (
          <div className="hidden grid-cols-[1fr_1rem_1fr_0.5fr] gap-2 pr-28 text-xs text-muted-foreground @xl:grid">
            <span>{t('ui.run.hostPathPlaceholder')}</span>
            <span />
            <span>{t('ui.run.volumeTarget')}</span>
            <span>{t('ui.run.volumeMode')}</span>
          </div>
        )}
        {volumeFields.map((row, i) => {
          const volumeErr = errors.volumes?.[i]
          const volumeError =
            volumeErr?.hostPath?.message ?? volumeErr?.containerPath?.message ?? volumeErr?.options?.message
          return (
            <div key={row.id} className="space-y-1">
              <div className="flex flex-row items-center gap-2">
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 @xl:grid-cols-[1fr_1rem_1fr_0.5fr]">
                  <Controller
                    control={control}
                    name={`volumes.${i}.hostPath`}
                    render={({ field, fieldState }) => (
                      <MonoInput
                        aria-label={t('ui.run.hostPathPlaceholder')}
                        placeholder={t('ui.run.hostPathPlaceholder')}
                        {...field}
                        aria-invalid={fieldState.invalid}
                      />
                    )}
                  />
                  <ArrowRight aria-hidden className="hidden size-4 self-center text-muted-foreground @xl:block" />
                  <Controller
                    control={control}
                    name={`volumes.${i}.containerPath`}
                    render={({ field, fieldState }) => (
                      <MonoInput
                        aria-label={t('ui.run.volumeTarget')}
                        placeholder={t('ui.run.containerPathPlaceholder')}
                        {...field}
                        aria-invalid={fieldState.invalid}
                      />
                    )}
                  />
                  <MonoInput
                    {...form.register(`volumes.${i}.options`)}
                    placeholder={t('ui.run.mountOptions')}
                    aria-label={t('ui.run.mountOptions')}
                    aria-invalid={!!errors.volumes?.[i]?.options}
                  />
                </div>
                <div className="flex shrink-0 items-center justify-end gap-2 @xl:w-[6.5rem]">
                  <Controller
                    control={control}
                    name={`volumes.${i}.readOnly`}
                    render={({ field }) => (
                      <CheckRow checked={field.value} onCheckedChange={field.onChange}>
                        {t('ui.run.readOnly')}
                      </CheckRow>
                    )}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={t('ui.run.removeEntry', { section: t('ui.run.volumes'), index: String(i + 1) })}
                    onClick={() => removeVolume(i)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
              {volumeError && (
                <p role="alert" className="text-xs text-destructive">
                  {volumeError}
                </p>
              )}
            </div>
          )
        })}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 border-dashed bg-transparent px-3 text-muted-foreground hover:text-foreground"
          onClick={() => appendVolume(emptyVolume())}
        >
          <Plus className="size-3" />
          {t('ui.run.addMount')}
        </Button>
      </SettingRow>
    </div>
  )
}
