import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useId } from 'react'
import { Controller, useForm } from 'react-hook-form'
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
import { FormFieldHint, FormFieldRow } from '@/shared/components/form-field'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Field, FieldGroup, FieldLabel } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { useCreateNetwork } from '@/features/networks/api/use-networks'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { toast } from '@/shared/components/toast'

interface NetworkCreateDialogProps {
  existing: { name: string }[]
  envId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export default function NetworkCreateDialog({ existing, envId, open, onOpenChange }: NetworkCreateDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const createNetwork = useCreateNetwork(envId)

  const form = useForm<NetworkCreateFormValues>({
    resolver: zodResolver(networkCreateFormSchema),
    defaultValues: networkCreateDefaultValues(),
    mode: 'onSubmit',
  })

  useEffect(() => {
    if (!open) return
    form.reset(networkCreateDefaultValues())
  }, [open, form])

  const onSubmit = createToastFormSubmit(form, (values) => {
    if (existing.some((item) => item.name === values.name)) {
      toast.warning(t('ui.validation.resourceExists', { name: values.name }))
      form.setFocus('name')
      return
    }
    const req: NetworkCreate = {
      name: values.name.trim(),
      driver: values.driver,
      subnet: values.subnet.trim() || null,
      gateway: values.gateway.trim() || null,
      internal: values.internal,
      attachable: values.attachable,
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
      open={open}
      onOpenChange={(next) => {
        if (!next && submitting) return
        onOpenChange(next)
      }}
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
      <form id={`${formId}-net-create`} onSubmit={onSubmit} className="contents">
        <FieldGroup className="gap-4">
          <div className="grid grid-cols-[3fr_2fr] gap-3">
            <Controller
              control={form.control}
              name="name"
              render={({ field, fieldState }) => (
                <FormFieldRow
                  label={t('ui.common.name')}
                  htmlFor={`${formId}-name`}
                  required
                  invalid={fieldState.invalid}
                >
                  <Input
                    id={`${formId}-name`}
                    {...field}
                    placeholder="my-net"
                    disabled={submitting}
                    aria-invalid={fieldState.invalid}
                  />
                </FormFieldRow>
              )}
            />
            <Controller
              control={form.control}
              name="driver"
              render={({ field, fieldState }) => (
                <FormFieldRow label={t('ui.table.driver')} required invalid={fieldState.invalid}>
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
          <div className="grid grid-cols-2 gap-3">
            <Controller
              control={form.control}
              name="subnet"
              render={({ field, fieldState }) => (
                <FormFieldRow label={t('ui.networks.subnet')} htmlFor={`${formId}-subnet`} invalid={fieldState.invalid}>
                  <Input
                    id={`${formId}-subnet`}
                    {...field}
                    placeholder="172.28.0.0/16"
                    disabled={submitting}
                    aria-invalid={fieldState.invalid}
                  />
                </FormFieldRow>
              )}
            />
            <Controller
              control={form.control}
              name="gateway"
              render={({ field, fieldState }) => (
                <FormFieldRow label={t('ui.networks.gateway')} htmlFor={`${formId}-gw`} invalid={fieldState.invalid}>
                  <Input
                    id={`${formId}-gw`}
                    {...field}
                    placeholder="172.28.0.1"
                    disabled={submitting}
                    aria-invalid={fieldState.invalid}
                  />
                </FormFieldRow>
              )}
            />
          </div>
          <FormFieldHint>{t('ui.networks.subnetHint')}</FormFieldHint>
          <Controller
            control={form.control}
            name="internal"
            render={({ field }) => (
              <Field orientation="horizontal">
                <FieldLabel className="flex cursor-pointer items-center gap-2 font-normal text-foreground">
                  <Checkbox
                    checked={field.value}
                    disabled={submitting}
                    onCheckedChange={(c) => field.onChange(c === true)}
                  />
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
                  <Checkbox
                    checked={field.value}
                    disabled={submitting}
                    onCheckedChange={(c) => field.onChange(c === true)}
                  />
                  {t('ui.networks.attachable')}
                </FieldLabel>
              </Field>
            )}
          />
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
