import type { ImageOperation } from '@/types/app-bindings'
import { zodResolver } from '@hookform/resolvers/zod'
import { pickFile } from '@/shared/lib/file-dialogs'
import { FolderUp } from 'lucide-react'
import { useId } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { imageImportFormSchema, type ImageImportFormValues } from '@/features/images/model/image-import-schema'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { FormFieldHint, FormFieldRow } from '@/shared/components/form-field'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { FieldGroup } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'

interface ImageImportDialogProps {
  path: string
  start: (request: ImageOperation) => void
  onOpenChange: (open: boolean) => void
}

export default function ImageImportDialog({ path, start, onOpenChange }: ImageImportDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const form = useForm<ImageImportFormValues>({
    resolver: zodResolver(imageImportFormSchema),
    defaultValues: { filePath: path },
    mode: 'onSubmit',
  })

  const handlePickFile = async () => {
    const current = form.getValues('filePath').trim()
    const selected = await pickFile({
      defaultPath: current || undefined,
      filters: [
        { name: 'Docker Image Archive', extensions: ['tar', 'tgz', 'gz', 'xz', 'zst'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })
    if (selected) {
      form.setValue('filePath', selected, {
        shouldDirty: true,
        shouldValidate: true,
      })
    }
  }

  const handleImport = createToastFormSubmit(form, (values) => {
    start({ kind: 'import', path: values.filePath.trim() })
  })

  return (
    <StandardDialog
      open
      onOpenChange={onOpenChange}
      title={t('ui.images.importTitle')}
      icon={FolderUp}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={`${formId}-import`}>
            <FolderUp />
            {t('ui.images.importTitle')}
          </Button>
        </div>
      }
    >
      <form id={`${formId}-import`} onSubmit={handleImport} className="space-y-4">
        <FieldGroup className="gap-4">
          <Controller
            control={form.control}
            name="filePath"
            render={({ field, fieldState }) => (
              <FormFieldRow
                label={t('ui.images.imageFile')}
                required
                invalid={fieldState.invalid}
                variant="title"
                contentClassName="gap-2"
                description={<FormFieldHint id={`${formId}-file-desc`}>{t('ui.images.imageFileHint')}</FormFieldHint>}
              >
                <div className="flex items-center gap-2">
                  <Input
                    {...field}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={`${formId}-file-desc`}
                    placeholder={t('ui.images.selectFilePlaceholder')}
                  />
                  <Button type="button" variant="outline" onClick={() => void handlePickFile()}>
                    <FolderUp />
                    {t('ui.common.selectFile')}
                  </Button>
                </div>
              </FormFieldRow>
            )}
          />
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
