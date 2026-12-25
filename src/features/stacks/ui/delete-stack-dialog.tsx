import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { useDeleteStack } from '@/features/stacks/api/use-stacks'
import type { StackSummary } from '@/types/app-bindings'

export function DeleteStackDialog({
  stack,
  composeAvailable = true,
  onClose,
  onDeleted,
}: {
  stack: StackSummary
  composeAvailable?: boolean
  onClose: () => void
  onDeleted: () => void
}) {
  const { t } = useTranslation()
  const [downRequested, setDown] = useState(false)
  const down = composeAvailable && downRequested
  const [volumes, setVolumes] = useState(false)
  const [files, setFiles] = useState(false)
  const remove = useDeleteStack(stack.environment_id, stack.id)
  const recordOnly = !down && !files
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      title={t('ui.stacks.deleteTitle', { name: stack.name })}
      icon={TriangleAlert}
      disableClose={remove.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={remove.isPending} onClick={onClose}>
            {t('ui.common.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(
                { down_first: down, remove_volumes: down && volumes, remove_files: files },
                { onSuccess: onDeleted }
              )
            }
          >
            {t(recordOnly ? 'ui.stacks.deleteRecordOnly' : 'ui.common.delete')}
          </Button>
        </div>
      }
    >
      <fieldset disabled={remove.isPending} className="space-y-4 text-sm">
        <label className="flex items-center gap-2">
          <Checkbox
            disabled={!composeAvailable}
            checked={down}
            onCheckedChange={(checked) => {
              setDown(checked)
              if (!checked) setVolumes(false)
            }}
          />
          {t('ui.stacks.downFirst')}
        </label>
        <label className="flex items-center gap-2 pl-6 text-destructive has-disabled:opacity-60">
          <Checkbox disabled={!down} checked={volumes} onCheckedChange={setVolumes} />
          {t('ui.stacks.volumes')}
        </label>
        <label className="flex items-center gap-2 text-destructive">
          <Checkbox checked={files} onCheckedChange={setFiles} />
          {t('ui.stacks.files')}
        </label>
        <code className="block rounded bg-muted p-2 text-xs break-all">{stack.working_dir}</code>
        {remove.isError && !recordOnly && <p className="text-xs text-muted-foreground">{t('ui.stacks.cleanupHint')}</p>}
      </fieldset>
    </StandardDialog>
  )
}
