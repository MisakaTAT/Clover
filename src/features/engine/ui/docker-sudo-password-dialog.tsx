import { useState, useId } from 'react'
import { useTranslation } from 'react-i18next'

import { KeyRound, Loader2 } from 'lucide-react'
import { FormTextField } from '@/shared/components/form-field'
import { Button } from '@/shared/ui/button'
import { FieldDescription, FieldGroup } from '@/shared/ui/field'
import { StandardDialog } from '@/shared/components/standard-dialog'

interface DockerSudoPasswordDialogProps {
  onOpenChange: (open: boolean) => void
  busy: boolean
  onSubmitPassword: (password: string) => void | Promise<void>
}

export default function DockerSudoPasswordDialog({
  onOpenChange,
  busy,
  onSubmitPassword,
}: DockerSudoPasswordDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const [password, setPassword] = useState('')
  return (
    <StandardDialog
      open
      onOpenChange={onOpenChange}
      title={t('ui.sudo.title')}
      icon={KeyRound}
      disableClose={busy}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={`${formId}-sudo`} disabled={busy || !password}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            {t('ui.common.confirm')}
          </Button>
        </div>
      }
    >
      <form
        id={`${formId}-sudo`}
        onSubmit={(event) => {
          event.preventDefault()
          if (busy || !password) return
          void onSubmitPassword(password)
        }}
        className="contents"
      >
        <FieldGroup className="gap-3">
          <FieldDescription>{t('ui.sudo.hint')}</FieldDescription>
          <FormTextField
            type="password"
            label={t('ui.sudo.label')}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t('ui.sudo.label')}
            disabled={busy}
            autoComplete="off"
          />
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
