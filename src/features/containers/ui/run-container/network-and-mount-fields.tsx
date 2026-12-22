import { LoadingState } from '@/shared/components/loading-state'
import type { Network } from '@/types/app-bindings'
import { Controller, useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { Button } from '@/shared/ui/button'
import { Field } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'

import { RADIO_ROW } from '@/features/containers/ui/run-container/form-styles'
import { SectionHint, CheckRow, FormSection, StackField } from '@/features/containers/ui/run-container/form-editors'

const BUILT_IN_NETWORKS = new Set(['bridge', 'host', 'none', 'default'])

function emptyPort(): RunContainerFormValues['ports'][number] {
  return { containerPort: 80, hostPort: null, protocol: 'tcp' }
}

function emptyVolume(): RunContainerFormValues['volumes'][number] {
  return { hostPath: '', containerPath: '', readOnly: false }
}

export function NetworkAndMountFields({
  form,
  networks,
  networksLoading,
}: {
  form: UseFormReturn<RunContainerFormValues>
  networks: Network[]
  networksLoading: boolean
}) {
  const { t } = useTranslation()
  const { control } = form
  const network = useWatch({ control, name: 'network' })
  const isCustomNetwork = Boolean(network.trim()) && !BUILT_IN_NETWORKS.has(network.trim().toLowerCase())
  const { fields: portFields, append: appendPort, remove: removePort } = useFieldArray({ control, name: 'ports' })
  const {
    fields: volumeFields,
    append: appendVolume,
    remove: removeVolume,
  } = useFieldArray({ control, name: 'volumes' })

  return (
    <>
      {/* 端口 */}
      <FormSection
        title={t('ui.run.ports')}
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1 px-2"
            onClick={() => appendPort(emptyPort())}
          >
            <Plus className="size-3" />
            {t('ui.run.addPortMapping')}
          </Button>
        }
        hint={t('ui.run.portsHint')}
      >
        <Controller
          control={control}
          name="publishAllPorts"
          render={({ field }) => (
            <RadioGroup
              value={field.value ? 'all' : 'mapped'}
              onValueChange={(v) => field.onChange(v === 'all')}
              className="flex flex-col gap-2"
              aria-label={t('ui.run.portModeLabel')}
            >
              <label className={RADIO_ROW}>
                <RadioGroupItem value="mapped" id="run-port-mode-mapped" />
                <span>{t('ui.run.portModeManual')}</span>
              </label>
              <label className={RADIO_ROW}>
                <RadioGroupItem value="all" id="run-port-mode-all" />
                <span>{t('ui.run.portModePublishAll')}</span>
              </label>
            </RadioGroup>
          )}
        />
        {portFields.length === 0 ? (
          <SectionHint>{t('ui.run.portsEmptyHint')}</SectionHint>
        ) : (
          <div className="space-y-2">
            {portFields.map((row, i) => (
              <div key={row.id} className="flex flex-row items-center gap-2 rounded-lg border border-border p-1">
                <div className="grid min-w-0 flex-1 grid-cols-4 gap-2">
                  <Controller
                    control={control}
                    name={`ports.${i}.hostIp`}
                    render={({ field }) => (
                      <Input {...field} value={field.value ?? ''} placeholder={t('ui.workbench.hostIp')} />
                    )}
                  />
                  <Controller
                    control={control}
                    name={`ports.${i}.hostPort`}
                    render={({ field, fieldState }) => (
                      <Input
                        {...field}
                        type="number"
                        min={0}
                        max={65535}
                        placeholder={t('ui.run.hostPortPlaceholder')}
                        value={field.value == null || field.value === 0 ? '' : field.value}
                        onChange={(e) => {
                          const t = e.target.value
                          if (t === '') {
                            field.onChange(null)
                            return
                          }
                          const n = parseInt(t, 10)
                          field.onChange(Number.isFinite(n) ? n : null)
                        }}
                        aria-invalid={fieldState.invalid}
                      />
                    )}
                  />
                  <Controller
                    control={control}
                    name={`ports.${i}.containerPort`}
                    render={({ field, fieldState }) => (
                      <Input
                        {...field}
                        type="number"
                        min={1}
                        max={65535}
                        placeholder={t('ui.run.containerPortPlaceholder')}
                        value={field.value || ''}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10)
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
                      <Select value={field.value || 'tcp'} onValueChange={field.onChange}>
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
                  size="icon-sm"
                  className="shrink-0 text-muted-foreground hover:text-red-500"
                  onClick={() => removePort(i)}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        )}
      </FormSection>

      {/* 网络 */}
      <FormSection
        title={t('ui.run.network')}
        hint={isCustomNetwork ? t('ui.run.networkCustomHint') : t('ui.run.networkDefaultHint')}
      >
        <Controller
          control={control}
          name="network"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="gap-2">
              <Select value={field.value.trim() || 'bridge'} onValueChange={field.onChange} disabled={networksLoading}>
                <SelectTrigger aria-invalid={fieldState.invalid} aria-busy={networksLoading}>
                  {networksLoading ? (
                    <LoadingState compact label={t('ui.run.networkLoading')} />
                  ) : (
                    <SelectValue placeholder={t('ui.run.selectNetwork')} />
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
            </Field>
          )}
        />
        <div className="grid grid-cols-2 gap-3">
          <Controller
            control={control}
            name="ipv4Address"
            render={({ field, fieldState }) => (
              <StackField label="IPv4" htmlFor="run-ctr-ipv4" invalid={fieldState.invalid}>
                <Input
                  id="run-ctr-ipv4"
                  {...field}
                  placeholder={t('ui.run.autoAssign')}
                  aria-invalid={fieldState.invalid}
                />
              </StackField>
            )}
          />
          <Controller
            control={control}
            name="ipv6Address"
            render={({ field, fieldState }) => (
              <StackField label="IPv6" htmlFor="run-ctr-ipv6" invalid={fieldState.invalid}>
                <Input
                  id="run-ctr-ipv6"
                  {...field}
                  placeholder={t('ui.run.autoAssign')}
                  aria-invalid={fieldState.invalid}
                />
              </StackField>
            )}
          />
        </div>
      </FormSection>

      {/* 数据卷 */}
      <FormSection
        title={t('ui.run.volumes')}
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1 px-2"
            onClick={() => appendVolume(emptyVolume())}
          >
            <Plus className="size-3" />
            {t('ui.run.addMount')}
          </Button>
        }
        hint={t('ui.run.volumesHint')}
      >
        {volumeFields.map((row, i) => (
          <div key={row.id} className="flex flex-row items-center gap-2 rounded-lg border border-border p-1">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
              <Controller
                control={control}
                name={`volumes.${i}.hostPath`}
                render={({ field, fieldState }) => (
                  <Input placeholder={t('ui.run.hostPathPlaceholder')} {...field} aria-invalid={fieldState.invalid} />
                )}
              />
              <Controller
                control={control}
                name={`volumes.${i}.containerPath`}
                render={({ field, fieldState }) => (
                  <Input
                    placeholder={t('ui.run.containerPathPlaceholder')}
                    {...field}
                    aria-invalid={fieldState.invalid}
                  />
                )}
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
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
                size="icon-sm"
                className="text-muted-foreground hover:text-red-500"
                onClick={() => removeVolume(i)}
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        ))}
      </FormSection>
    </>
  )
}
