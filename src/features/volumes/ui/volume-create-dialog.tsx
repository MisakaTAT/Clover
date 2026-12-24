import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useId } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import {
  volumeCreateDefaultValues,
  volumeDriverOptions,
  volumeCreateFormSchema,
  type VolumeCreateFormValues,
} from '@/features/volumes/model/volume-create-schema'
import { Loader2, Plus } from 'lucide-react'
import { VolumeIcon } from '@/shared/lib/resource-icons'
import { FormFieldRow } from '@/shared/components/form-field'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Field, FieldGroup, FieldLabel } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { useCreateVolume } from '@/features/volumes/api/use-volumes'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { toast } from '@/shared/components/toast'

interface VolumeCreateDialogProps {
  existing: { name: string }[]
  envId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export default function VolumeCreateDialog({ existing, envId, open, onOpenChange }: VolumeCreateDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const createVolume = useCreateVolume(envId)

  const form = useForm<VolumeCreateFormValues>({
    resolver: zodResolver(volumeCreateFormSchema),
    defaultValues: volumeCreateDefaultValues(),
    mode: 'onSubmit',
  })

  const enableNfs = form.watch('enableNfs')

  useEffect(() => {
    if (!open) return
    form.reset(volumeCreateDefaultValues())
  }, [open, form])

  const onSubmit = createToastFormSubmit(form, (values) => {
    if (existing.some((item) => item.name === values.name)) {
      toast.warning(t('ui.validation.resourceExists', { name: values.name }))
      form.setFocus('name')
      return
    }
    createVolume.mutate(
      {
        name: values.name.trim(),
        driver: 'local',
        driverOpts: volumeDriverOptions(values),
      },
      {
        onSuccess: () => {
          toast.success(t('ui.volumes.created'))
          onOpenChange(false)
        },
      }
    )
  })

  const submitting = createVolume.isPending

  return (
    <StandardDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && submitting) return
        onOpenChange(next)
      }}
      title={t('ui.volumes.createTitle')}
      icon={VolumeIcon}
      disableClose={submitting}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={`${formId}-vol-create`} disabled={submitting}>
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
      <form id={`${formId}-vol-create`} onSubmit={onSubmit} className="contents">
        <FieldGroup className="gap-4">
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
                  placeholder="my-volume"
                  disabled={submitting}
                  aria-invalid={fieldState.invalid}
                />
              </FormFieldRow>
            )}
          />
          <Controller
            control={form.control}
            name="enableNfs"
            render={({ field }) => (
              <Field orientation="horizontal">
                <FieldLabel className="flex cursor-pointer items-center gap-2 font-normal text-foreground">
                  <Checkbox
                    checked={field.value}
                    disabled={submitting}
                    onCheckedChange={(c) => field.onChange(c === true)}
                  />
                  {t('ui.volumes.enableNfs')}
                </FieldLabel>
              </Field>
            )}
          />

          {enableNfs ? (
            <>
              <Controller
                control={form.control}
                name="nfsAddr"
                render={({ field, fieldState }) => (
                  <FormFieldRow
                    label={t('ui.volumes.nfsAddr')}
                    htmlFor={`${formId}-nfs-addr`}
                    required
                    invalid={fieldState.invalid}
                  >
                    <Input
                      id={`${formId}-nfs-addr`}
                      {...field}
                      placeholder={t('ui.volumes.nfsAddrPlaceholder')}
                      disabled={submitting}
                      aria-invalid={fieldState.invalid}
                    />
                  </FormFieldRow>
                )}
              />
              <div className="grid grid-cols-2 gap-3">
                <Controller
                  control={form.control}
                  name="nfsVersion"
                  render={({ field, fieldState }) => (
                    <FormFieldRow
                      label={t('ui.volumes.nfsVersion')}
                      htmlFor={`${formId}-nfs-ver`}
                      invalid={fieldState.invalid}
                    >
                      <Input
                        id={`${formId}-nfs-ver`}
                        {...field}
                        placeholder="4.1"
                        disabled={submitting}
                        aria-invalid={fieldState.invalid}
                      />
                    </FormFieldRow>
                  )}
                />
                <Controller
                  control={form.control}
                  name="nfsMount"
                  render={({ field, fieldState }) => (
                    <FormFieldRow
                      label={t('ui.volumes.nfsMount')}
                      htmlFor={`${formId}-nfs-mount`}
                      required
                      invalid={fieldState.invalid}
                    >
                      <Input
                        id={`${formId}-nfs-mount`}
                        {...field}
                        placeholder="/nfs-share"
                        disabled={submitting}
                        aria-invalid={fieldState.invalid}
                      />
                    </FormFieldRow>
                  )}
                />
              </div>
              <Controller
                control={form.control}
                name="nfsOptions"
                render={({ field, fieldState }) => (
                  <FormFieldRow
                    label={t('ui.volumes.nfsOptions')}
                    htmlFor={`${formId}-nfs-opt`}
                    invalid={fieldState.invalid}
                  >
                    <Input
                      id={`${formId}-nfs-opt`}
                      {...field}
                      placeholder="rw,noatime,rsize=8192,wsize=8192,tcp,timeo=14"
                      disabled={submitting}
                      aria-invalid={fieldState.invalid}
                    />
                  </FormFieldRow>
                )}
              />
            </>
          ) : null}
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
