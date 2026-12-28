import type { ImageOperation } from '@/types/app-bindings'
import { zodResolver } from '@hookform/resolvers/zod'
import { pickDirectory, pickFile } from '@/shared/lib/file-dialogs'
import { FileArchive, FolderOpen, FolderUp } from 'lucide-react'
import { useId } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { imageArchiveFormSchema } from '@/features/images/model/image-archive-schema'
import { MonoInput } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { FormFieldRow } from '@/shared/components/form-field'
import { Button } from '@/shared/ui/button'
import { FieldDescription, FieldGroup } from '@/shared/ui/field'

interface ImageArchiveDialogProps {
  start: (request: ImageOperation) => void
  initial: Extract<ImageOperation, { kind: 'import' | 'export' }>
  onOpenChange: (open: boolean) => void
}

export default function ImageArchiveDialog({ start, initial, onOpenChange }: ImageArchiveDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const form = useForm<typeof initial>({ resolver: zodResolver(imageArchiveFormSchema), defaultValues: initial })
  const exporting = initial.kind === 'export'
  const Icon = exporting ? FileArchive : FolderUp
  const path = exporting ? 'directory' : 'path'
  const pathState = form.getFieldState(path, form.formState)
  const nameState = form.getFieldState('file_name', form.formState)
  const pathInvalid = pathState.invalid
  const nameInvalid = nameState.invalid
  const pathError = pathState.error?.message
  const nameError = nameState.error?.message

  const pickPath = async () => {
    const defaultPath = form.getValues(path).trim() || undefined
    const selected = exporting
      ? await pickDirectory({ defaultPath })
      : await pickFile({
          defaultPath,
          filters: [
            { name: 'Docker Image Archive', extensions: ['tar', 'tgz', 'gz', 'xz', 'zst'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        })
    if (selected?.trim()) form.setValue(path, selected, { shouldDirty: true, shouldValidate: true })
  }

  return (
    <StandardDialog
      open
      onOpenChange={onOpenChange}
      title={t(exporting ? 'ui.images.exportTitle' : 'ui.images.importTitle')}
      icon={Icon}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={formId}>
            <Icon />
            {t(exporting ? 'ui.images.exportToLocal' : 'ui.images.importTitle')}
          </Button>
        </div>
      }
    >
      <form id={formId} noValidate onSubmit={form.handleSubmit(start)} className="space-y-4">
        <FieldGroup className="gap-4">
          {exporting && (
            <FormFieldRow
              label={t('ui.images.fileName')}
              required
              invalid={nameInvalid}
              error={nameError}
              errorId={formId + '-name-error'}
              variant="title"
              description={
                <FieldDescription id={formId + '-name-desc'}>{t('ui.images.fileNameHint')}</FieldDescription>
              }
            >
              <MonoInput
                {...form.register('file_name')}
                aria-invalid={nameInvalid}
                aria-describedby={[formId + '-name-desc', nameError && formId + '-name-error']
                  .filter(Boolean)
                  .join(' ')}
                placeholder="nginx_latest.tar"
              />
            </FormFieldRow>
          )}
          <FormFieldRow
            label={t(exporting ? 'ui.images.saveDirectory' : 'ui.images.imageFile')}
            required
            invalid={pathInvalid}
            error={pathError}
            errorId={formId + '-path-error'}
            variant="title"
            contentClassName="gap-2"
            description={
              <FieldDescription id={formId + '-path-desc'}>
                {t(exporting ? 'ui.images.saveDirectoryHint' : 'ui.images.imageFileHint')}
              </FieldDescription>
            }
          >
            <div className="flex items-center gap-2">
              <MonoInput
                {...form.register(path)}
                aria-invalid={pathInvalid}
                aria-describedby={[formId + '-path-desc', pathError && formId + '-path-error']
                  .filter(Boolean)
                  .join(' ')}
                placeholder={t(exporting ? 'ui.images.selectDirectoryPlaceholder' : 'ui.images.selectFilePlaceholder')}
              />
              <Button type="button" variant="outline" onClick={() => void pickPath()}>
                {exporting ? <FolderOpen /> : <FolderUp />}
                {t(exporting ? 'ui.common.selectDirectory' : 'ui.common.selectFile')}
              </Button>
            </div>
          </FormFieldRow>
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
