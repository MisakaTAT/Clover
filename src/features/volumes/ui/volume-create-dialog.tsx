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
import { FormTextField } from '@/shared/components/form-field'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Field, FieldGroup, FieldLabel } from '@/shared/ui/field'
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
      <form id={`${formId}-vol-create`} onSubmit={onSubmit} className="contents">
        <FieldGroup className="gap-4">
          <FormTextField
            label={t('ui.common.name')}
            {...form.register('name')}
            invalid={!!form.formState.errors.name}
            placeholder="my-volume"
            disabled={submitting}
            required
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
              <FormTextField
                label={t('ui.volumes.nfsAddr')}
                {...form.register('nfsAddr')}
                invalid={!!form.formState.errors.nfsAddr}
                placeholder={t('ui.volumes.nfsAddrPlaceholder')}
                disabled={submitting}
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <FormTextField
                  label={t('ui.volumes.nfsVersion')}
                  {...form.register('nfsVersion')}
                  invalid={!!form.formState.errors.nfsVersion}
                  placeholder="4.1"
                  disabled={submitting}
                />
                <FormTextField
                  label={t('ui.volumes.nfsMount')}
                  {...form.register('nfsMount')}
                  invalid={!!form.formState.errors.nfsMount}
                  placeholder="/nfs-share"
                  disabled={submitting}
                  required
                />
              </div>
              <FormTextField
                label={t('ui.volumes.nfsOptions')}
                {...form.register('nfsOptions')}
                invalid={!!form.formState.errors.nfsOptions}
                placeholder="rw,noatime,rsize=8192,wsize=8192,tcp,timeo=14"
                disabled={submitting}
              />
            </>
          ) : null}
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
