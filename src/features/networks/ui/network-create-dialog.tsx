import { zodResolver } from '@hookform/resolvers/zod'
import { useId } from 'react'
import { Controller, FormProvider, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import {
  networkCreateDefaultValues,
  networkDrivers,
  networkCreateFormSchema,
  type NetworkCreateFormValues,
} from '@/features/networks/model/network-create-schema'
import type { NetworkCreate } from '@/types/app-bindings'
import { Loader2, Plus } from 'lucide-react'
import { NetworkIcon } from '@/shared/lib/resource-icons'
import { DriverOptions } from '@/shared/components/driver-options'
import { driverOptionsMap } from '@/shared/lib/form-zod'
import { FormFieldRow, FormTextField } from '@/shared/components/form-field'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { FieldDescription, Field, FieldGroup, FieldLabel } from '@/shared/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { useCreateNetwork } from '@/features/networks/api/use-networks'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { toast } from '@/shared/components/toast'

interface NetworkCreateDialogProps {
  existing: { name: string }[]
  envId: string
  onOpenChange: (open: boolean) => void
}

export default function NetworkCreateDialog({ existing, envId, onOpenChange }: NetworkCreateDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const createNetwork = useCreateNetwork(envId)

  const form = useForm<NetworkCreateFormValues>({
    resolver: zodResolver(networkCreateFormSchema),
    defaultValues: networkCreateDefaultValues(),
    mode: 'onSubmit',
  })

  const [driver, subnet] = useWatch({ control: form.control, name: ['driver', 'subnet'] })
  const ipv6Subnet = subnet.includes(':')
  const onSubmit = form.handleSubmit((values) => {
    if (existing.some((item) => item.name === values.name)) {
      form.setError('name', { message: t('ui.validation.resourceExists', { name: values.name }) })
      form.setFocus('name')
      return
    }
    const req: NetworkCreate = {
      name: values.name,
      driver: values.driver,
      subnet: values.subnet || null,
      gateway: values.gateway || null,
      internal: values.internal,
      attachable: values.attachable,
      enable_ipv6: values.enableIpv6 || values.subnet.includes(':'),
      options: driverOptionsMap(values.options),
    }
    createNetwork.mutate(req, {
      onSuccess: () => {
        toast.success(t('ui.networks.created'))
        onOpenChange(false)
      },
    })
  })

  const submitting = createNetwork.isPending

  return (
    <StandardDialog
      open
      onOpenChange={onOpenChange}
      title={t('ui.networks.createTitle')}
      icon={NetworkIcon}
      disableClose={submitting}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={`${formId}-net-create`} disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="animate-spin" />
                {t('ui.common.creating')}
              </>
            ) : (
              <>
                <Plus />
                {t('ui.common.create')}
              </>
            )}
          </Button>
        </div>
      }
    >
      <form id={`${formId}-net-create`} noValidate onSubmit={onSubmit} className="contents">
        <FieldGroup className="gap-4">
          <div className="grid grid-cols-[3fr_2fr] items-start gap-3">
            <FormTextField
              label={t('ui.common.name')}
              {...form.register('name')}
              error={form.formState.errors.name?.message}
              placeholder="my-net"
              disabled={submitting}
              required
            />
            <Controller
              control={form.control}
              name="driver"
              render={({ field, fieldState }) => (
                <FormFieldRow
                  label={t('ui.table.driver')}
                  required
                  invalid={fieldState.invalid}
                  error={fieldState.error?.message}
                >
                  <Select value={field.value} onValueChange={field.onChange} disabled={submitting}>
                    <SelectTrigger className="w-full" aria-invalid={fieldState.invalid}>
                      <SelectValue placeholder={t('ui.docker.selectDriver')} />
                    </SelectTrigger>
                    <SelectContent align="start">
                      {networkDrivers.map((driver) => (
                        <SelectItem key={driver} value={driver}>
                          {driver}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormFieldRow>
              )}
            />
          </div>
          <div className="grid grid-cols-2 items-start gap-3">
            <FormTextField
              label={t('ui.networks.subnet')}
              mono
              {...form.register('subnet')}
              error={form.formState.errors.subnet?.message}
              placeholder="172.28.0.0/16"
              disabled={submitting}
            />
            <FormTextField
              label={t('ui.networks.gateway')}
              mono
              {...form.register('gateway')}
              error={form.formState.errors.gateway?.message}
              placeholder="172.28.0.1"
              disabled={submitting}
            />
          </div>
          <FieldDescription>{t('ui.networks.subnetHint')}</FieldDescription>
          <Controller
            control={form.control}
            name="enableIpv6"
            render={({ field }) => (
              <Field orientation="horizontal">
                <FieldLabel className="flex cursor-pointer items-center gap-2 font-normal text-foreground">
                  <Checkbox
                    checked={ipv6Subnet || field.value}
                    disabled={submitting || ipv6Subnet}
                    onCheckedChange={field.onChange}
                  />
                  {t('ui.networks.enableIpv6')}
                </FieldLabel>
              </Field>
            )}
          />
          <Controller
            control={form.control}
            name="internal"
            render={({ field }) => (
              <Field orientation="horizontal">
                <FieldLabel className="flex cursor-pointer items-center gap-2 font-normal text-foreground">
                  <Checkbox checked={field.value} disabled={submitting} onCheckedChange={field.onChange} />
                  {t('ui.networks.internal')}
                </FieldLabel>
              </Field>
            )}
          />
          <Controller
            control={form.control}
            name="attachable"
            render={({ field }) => (
              <Field orientation="horizontal">
                <FieldLabel className="flex cursor-pointer items-center gap-2 font-normal text-foreground">
                  <Checkbox checked={field.value} disabled={submitting} onCheckedChange={field.onChange} />
                  {t('ui.networks.attachable')}
                </FieldLabel>
              </Field>
            )}
          />
          <FormProvider {...form}>
            <DriverOptions disabled={submitting} suggestParent={driver === 'macvlan' || driver === 'ipvlan'} />
          </FormProvider>
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
