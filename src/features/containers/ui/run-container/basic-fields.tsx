import { ArrowDownToLine } from 'lucide-react'
import { ContainerIcon, ImageIcon } from '@/shared/lib/resource-icons'
import { useMemo } from 'react'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { Controller, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useImages } from '@/features/images/api/use-images'
import { useNetworks } from '@/features/networks/api/use-networks'
import { listSelectableImageRefs } from '@/shared/lib/docker-image-ref'
import { MonoInput } from '@/shared/components'
import { Input } from '@/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { Switch } from '@/shared/ui/switch'
import { Spinner } from '@/shared/ui/spinner'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { SettingRow } from '@/features/containers/ui/run-container/form-editors'
import { NetworkAndMountFields } from '@/features/containers/ui/run-container/network-and-mount-fields'
import { RestartFields } from '@/features/containers/ui/run-container/runtime-fields'
import { CHECK_ROW } from '@/features/containers/ui/run-container/form-styles'

export function BasicFields({
  form,
  envId,
  recreate,
}: {
  form: UseFormReturn<RunContainerFormValues>
  envId: string
  recreate: boolean
}) {
  const { t } = useTranslation()
  const images = useImages(envId)
  const networks = useNetworks(envId)
  const refs = useMemo(() => listSelectableImageRefs(images.data ?? []), [images.data])
  const {
    control,
    formState: { errors },
  } = form
  const policies = { missing: t('ui.run.pullMissing'), always: t('ui.run.pullAlways'), never: t('ui.run.pullNever') }
  return (
    <div className="space-y-5">
      <div className="space-y-4">
        <SettingRow label={t('ui.run.image') + ' *'} htmlFor="run-image" icon={ImageIcon}>
          <div className="grid items-center gap-2 @lg:grid-cols-[minmax(0,1fr)_12rem]">
            <Controller
              control={control}
              name="image"
              render={({ field, fieldState }) => (
                <Autocomplete.Root items={refs} value={field.value} onValueChange={field.onChange} limit={50}>
                  <div className="relative min-w-0">
                    <Autocomplete.Input
                      render={<MonoInput placeholder={t('ui.run.imagePlaceholder')} />}
                      id="run-image"
                      name={field.name}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      aria-invalid={fieldState.invalid}
                      required
                      autoComplete="off"
                    />
                    {images.isPending && <Spinner className="absolute top-2 right-2 size-4 text-muted-foreground" />}
                  </div>
                  <Autocomplete.Portal>
                    <Autocomplete.Positioner sideOffset={4} className="z-50">
                      <Autocomplete.Popup className="w-(--anchor-width) rounded-lg border bg-popover text-popover-foreground data-empty:hidden">
                        <Autocomplete.List className="max-h-64 overflow-auto p-1">
                          {(ref: string) => (
                            <Autocomplete.Item
                              key={ref}
                              value={ref}
                              title={ref}
                              className="cursor-default truncate rounded-md px-2 py-1.5 font-mono text-xs data-highlighted:bg-accent"
                            >
                              {ref}
                            </Autocomplete.Item>
                          )}
                        </Autocomplete.List>
                      </Autocomplete.Popup>
                    </Autocomplete.Positioner>
                  </Autocomplete.Portal>
                </Autocomplete.Root>
              )}
            />
            <Controller
              control={control}
              name="pullPolicy"
              render={({ field }) =>
                recreate ? (
                  <label className={CHECK_ROW + ' h-8'}>
                    <Switch
                      checked={field.value === 'always'}
                      onCheckedChange={(checked) => field.onChange(checked ? 'always' : 'missing')}
                    />
                    {t('ui.workbench.pull')}
                  </label>
                ) : (
                  <Select items={policies} value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger
                      id="run-pull"
                      aria-label={t('ui.run.pullPolicy')}
                      title={t('ui.run.pullPolicy')}
                      className="w-full"
                    >
                      <ArrowDownToLine className="text-muted-foreground" />
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="start">
                      {Object.entries(policies).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )
              }
            />
          </div>
          {errors.image?.message && (
            <p id="run-image-error" role="alert" className="text-xs text-destructive">
              {errors.image.message}
            </p>
          )}
          {images.isError && <p className="text-xs text-destructive">{t('ui.run.loadImagesFailed')}</p>}
        </SettingRow>
        <SettingRow icon={ContainerIcon} label={t('ui.run.containerName')} htmlFor="run-ctr-name">
          <div className="grid items-start gap-2 @lg:grid-cols-[minmax(0,1fr)_12rem]">
            <div className="grid min-w-0 gap-1">
              <Controller
                control={control}
                name="name"
                render={({ field, fieldState }) => (
                  <Input
                    {...field}
                    id="run-ctr-name"
                    placeholder={t('ui.run.namePlaceholder')}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={fieldState.error?.message ? 'run-ctr-name-error' : undefined}
                  />
                )}
              />
              {errors.name?.message && (
                <p id="run-ctr-name-error" role="alert" className="text-xs text-destructive">
                  {errors.name.message}
                </p>
              )}
            </div>
            <div className="grid min-w-0 gap-1">
              <MonoInput
                {...form.register('platform')}
                id="run-platform"
                aria-label={t('ui.run.platform')}
                title={t('ui.run.platform')}
                placeholder={t('ui.run.platformPlaceholder')}
                aria-invalid={!!errors.platform}
                aria-describedby={errors.platform?.message ? 'run-platform-error' : undefined}
              />
              {errors.platform?.message && (
                <p id="run-platform-error" role="alert" className="text-xs text-destructive">
                  {errors.platform.message}
                </p>
              )}
            </div>
          </div>
        </SettingRow>
        <RestartFields form={form} />
      </div>
      <NetworkAndMountFields
        form={form}
        networks={networks.data ?? []}
        networksLoading={networks.isPending}
        networksError={networks.isError}
      />
    </div>
  )
}
