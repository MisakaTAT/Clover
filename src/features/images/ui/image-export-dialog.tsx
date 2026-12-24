import type { ImageOperation } from '@/types/app-bindings'
import { zodResolver } from '@hookform/resolvers/zod'
import { pickDirectory } from '@/shared/lib/file-dialogs'
import { FileArchive, FolderOpen } from 'lucide-react'
import { useId } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { imageExportFormSchema, type ImageExportFormValues } from '@/features/images/model/image-export-schema'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { FormFieldHint, FormFieldRow } from '@/shared/components/form-field'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { FieldGroup } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'

interface ImageExportDialogProps {
  start: (request: ImageOperation) => void
  initial: Extract<ImageOperation, { kind: 'export' }>
  onOpenChange: (open: boolean) => void
}

export default function ImageExportDialog({ start, initial, onOpenChange }: ImageExportDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const form = useForm<ImageExportFormValues>({
    resolver: zodResolver(imageExportFormSchema),
    defaultValues: { fileName: initial.file_name, directory: initial.directory },
    mode: 'onSubmit',
  })

  const handlePickDirectory = async () => {
    const current = form.getValues('directory').trim()
    const selected = await pickDirectory({
      defaultPath: current || undefined,
    })
    if (typeof selected === 'string' && selected.trim()) {
      form.setValue('directory', selected, { shouldDirty: true, shouldValidate: true })
    }
  }

  const handleExport = createToastFormSubmit(form, (values) => {
    start({
      ...initial,
      directory: values.directory.trim(),
      file_name: values.fileName.trim(),
    })
  })

  return (
    <StandardDialog
      open
      onOpenChange={onOpenChange}
      title={t('ui.images.exportTitle')}
      icon={FileArchive}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={`${formId}-export`}>
            <FileArchive />
            {t('ui.images.exportToLocal')}
          </Button>
        </div>
      }
    >
      <form id={`${formId}-export`} onSubmit={handleExport} className="space-y-4">
        <FieldGroup className="gap-4">
          <Controller
            control={form.control}
            name="fileName"
            render={({ field, fieldState }) => (
              <FormFieldRow
                label={t('ui.images.fileName')}
                required
                invalid={fieldState.invalid}
                variant="title"
                description={<FormFieldHint id={`${formId}-name-desc`}>{t('ui.images.fileNameHint')}</FormFieldHint>}
              >
                <Input
                  {...field}
                  aria-invalid={fieldState.invalid}
                  aria-describedby={`${formId}-name-desc`}
                  placeholder="nginx_latest.tar"
                />
              </FormFieldRow>
            )}
          />

          <Controller
            control={form.control}
            name="directory"
            render={({ field, fieldState }) => (
              <FormFieldRow
                label={t('ui.images.saveDirectory')}
                required
                invalid={fieldState.invalid}
                variant="title"
                contentClassName="gap-2"
                description={
                  <FormFieldHint id={`${formId}-dir-desc`}>{t('ui.images.saveDirectoryHint')}</FormFieldHint>
                }
              >
                <div className="flex items-center gap-2">
                  <Input
                    {...field}
                    aria-invalid={fieldState.invalid}
                    aria-describedby={`${formId}-dir-desc`}
                    placeholder={t('ui.images.selectDirectoryPlaceholder')}
                  />
                  <Button type="button" variant="outline" onClick={() => void handlePickDirectory()}>
                    <FolderOpen />
                    {t('ui.common.selectDirectory')}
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
