import { zodResolver } from '@hookform/resolvers/zod'
import { useId } from 'react'
import { Controller, FormProvider, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import {
  volumeCreateDefaultValues,
  volumeDriverOptions,
  volumeCreateFormSchema,
  type VolumeCreateFormValues,
} from '@/features/volumes/model/volume-create-schema'
import { Loader2, Plus } from 'lucide-react'
import { VolumeIcon } from '@/shared/lib/resource-icons'
import { DriverOptions } from '@/shared/components/driver-options'
import { FormTextField } from '@/shared/components/form-field'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Field, FieldGroup, FieldLabel } from '@/shared/ui/field'
import { useCreateVolume } from '@/features/volumes/api/use-volumes'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { toast } from '@/shared/components/toast'

interface VolumeCreateDialogProps {
  existing: { name: string }[]
  envId: string
  onOpenChange: (open: boolean) => void
}

export default function VolumeCreateDialog({ existing, envId, onOpenChange }: VolumeCreateDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const createVolume = useCreateVolume(envId)

  const form = useForm<VolumeCreateFormValues>({
    resolver: zodResolver(volumeCreateFormSchema),
    defaultValues: volumeCreateDefaultValues(),
    mode: 'onSubmit',
  })

  const enableNfs = form.watch('enableNfs')
  const driver = form.watch('driver').trim() || 'local'

  const onSubmit = form.handleSubmit((values) => {
    if (existing.some((item) => item.name === values.name)) {
      form.setError('name', { message: t('ui.validation.resourceExists', { name: values.name }) })
      form.setFocus('name')
      return
    }
    createVolume.mutate(
      {
        name: values.name,
        driver: values.driver || 'local',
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
      open
      onOpenChange={onOpenChange}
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
      <form id={`${formId}-vol-create`} noValidate onSubmit={onSubmit} className="contents">
        <FieldGroup className="gap-4">
          <div className="grid grid-cols-[3fr_2fr] items-start gap-3">
            <FormTextField
              label={t('ui.common.name')}
              {...form.register('name')}
              error={form.formState.errors.name?.message}
              placeholder="my-volume"
              disabled={submitting}
              required
            />
            <FormTextField
              label={t('ui.table.driver')}
              mono
              {...form.register('driver')}
              error={form.formState.errors.driver?.message}
              placeholder="local"
              disabled={submitting || enableNfs}
            />
          </div>
          <Controller
            control={form.control}
            name="enableNfs"
            render={({ field }) => (
              <Field orientation="horizontal">
                <FieldLabel className="flex cursor-pointer items-center gap-2 font-normal text-foreground">
                  <Checkbox
                    checked={field.value}
                    disabled={submitting || driver !== 'local'}
                    onCheckedChange={field.onChange}
                  />
                  {t('ui.volumes.enableNfs')}
                </FieldLabel>
              </Field>
            )}
          />

          {enableNfs ? (
            <>
              <FormTextField
                label={t('ui.volumes.nfsAddr')}
                mono
                {...form.register('nfsAddr')}
                error={form.formState.errors.nfsAddr?.message}
                placeholder={t('ui.volumes.nfsAddrPlaceholder')}
                disabled={submitting}
                required
              />
              <div className="grid grid-cols-2 items-start gap-3">
                <FormTextField
                  label={t('ui.volumes.nfsVersion')}
                  mono
                  {...form.register('nfsVersion')}
                  error={form.formState.errors.nfsVersion?.message}
                  placeholder="4.1"
                  disabled={submitting}
                />
                <FormTextField
                  label={t('ui.volumes.nfsMount')}
                  mono
                  {...form.register('nfsMount')}
                  error={form.formState.errors.nfsMount?.message}
                  placeholder="/nfs-share"
                  disabled={submitting}
                  required
                />
              </div>
              <FormTextField
                label={t('ui.volumes.nfsOptions')}
                mono
                {...form.register('nfsOptions')}
                error={form.formState.errors.nfsOptions?.message}
                placeholder="rw,noatime,rsize=8192,wsize=8192,tcp,timeo=14"
                disabled={submitting}
              />
            </>
          ) : null}
          <FormProvider {...form}>
            <DriverOptions disabled={submitting} />
          </FormProvider>
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
