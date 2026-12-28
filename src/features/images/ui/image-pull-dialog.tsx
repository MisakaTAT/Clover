import type { ImageOperation } from '@/types/app-bindings'
import { zodResolver } from '@hookform/resolvers/zod'
import { useId } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import {
  imagePullDefaultValues,
  imagePullFormSchema,
  type ImagePullFormValues,
} from '@/features/images/model/image-pull-schema'
import { ArrowDownToLine } from 'lucide-react'
import { MonoInput } from '@/shared/components'
import { FormFieldRow, FormTextField } from '@/shared/components/form-field'
import { Button } from '@/shared/ui/button'
import { StandardDialog } from '@/shared/components/standard-dialog'

interface ImagePullDialogProps {
  start: (request: ImageOperation) => void
  onOpenChange: (open: boolean) => void
}

export default function ImagePullDialog({ start, onOpenChange }: ImagePullDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const form = useForm<ImagePullFormValues>({
    resolver: zodResolver(imagePullFormSchema),
    defaultValues: imagePullDefaultValues(),
    mode: 'onSubmit',
  })
  const handlePull = form.handleSubmit(({ image, platform }) => {
    start({ kind: 'pull', image, platform: platform || null })
  })
  return (
    <StandardDialog open onOpenChange={onOpenChange} title={t('ui.images.pull')} icon={ArrowDownToLine}>
      <form id={`${formId}-pull`} noValidate onSubmit={handlePull} className="grid gap-4">
        <Controller
          control={form.control}
          name="image"
          render={({ field, fieldState }) => (
            <FormFieldRow
              label={t('ui.images.imageRef')}
              required
              invalid={fieldState.invalid}
              error={fieldState.error?.message}
              errorId={`${formId}-image-error`}
              variant="title"
              className="w-full"
              contentClassName="gap-2"
            >
              <MonoInput
                id={`${formId}-image`}
                aria-invalid={fieldState.invalid}
                aria-describedby={fieldState.error?.message ? `${formId}-image-error` : undefined}
                {...field}
                placeholder="nginx:latest"
              />
            </FormFieldRow>
          )}
        />
        <div className="flex items-end gap-2">
          <FormTextField
            label={t('ui.images.platform')}
            mono
            error={form.formState.errors.platform?.message}
            {...form.register('platform')}
            placeholder="linux/amd64"
          />
          <Button type="submit" className="shrink-0">
            <ArrowDownToLine /> {t('ui.images.pullAction')}
          </Button>
        </div>
      </form>
    </StandardDialog>
  )
}
