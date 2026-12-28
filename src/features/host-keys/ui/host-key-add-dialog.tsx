import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Controller, useForm } from 'react-hook-form'
import { Fingerprint, Loader2 } from 'lucide-react'
import { MonoInput } from '@/shared/components'
import { FormFieldRow, FormTextField } from '@/shared/components/form-field'
import { Button } from '@/shared/ui/button'
import { FieldDescription, FieldGroup } from '@/shared/ui/field'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { useTrustHostKey } from '@/features/host-keys/api/use-host-keys'
import {
  hostKeyAddDefaultValues,
  hostKeyAddFormSchema,
  type HostKeyAddFormValues,
} from '@/features/host-keys/model/host-key-add-schema'

interface HostKeyAddDialogProps {
  onOpenChange: (open: boolean) => void
}

export default function HostKeyAddDialog({ onOpenChange }: HostKeyAddDialogProps) {
  const { t } = useTranslation()
  const formId = useId()
  const trust = useTrustHostKey()

  const form = useForm<HostKeyAddFormValues>({
    resolver: zodResolver(hostKeyAddFormSchema),
    defaultValues: hostKeyAddDefaultValues(),
    mode: 'onSubmit',
  })

  const onSubmit = form.handleSubmit((values) => {
    trust.mutate(
      { host: values.host, port: values.port, fingerprint: values.fingerprint },
      { onSuccess: () => onOpenChange(false) }
    )
  })

  const submitting = trust.isPending

  return (
    <StandardDialog
      open
      onOpenChange={onOpenChange}
      title={t('ui.hostKeys.addTitle')}
      icon={Fingerprint}
      disableClose={submitting}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={`${formId}-host-key-add`} disabled={submitting}>
            {submitting ? <Loader2 className="animate-spin" /> : null}
            {t('ui.common.add')}
          </Button>
        </div>
      }
    >
      <form id={`${formId}-host-key-add`} noValidate onSubmit={onSubmit} className="contents">
        <FieldGroup className="gap-4">
          <FormTextField
            label={t('ui.hostKeys.hostLabel')}
            {...form.register('host')}
            mono
            error={form.formState.errors.host?.message}
            placeholder={t('ui.hostKeys.hostPlaceholder')}
            autoComplete="off"
            disabled={submitting}
            required
          />

          <Controller
            control={form.control}
            name="port"
            render={({ field, fieldState }) => (
              <FormFieldRow
                label={t('ui.hostKeys.portLabel')}
                htmlFor={`${formId}-port`}
                required
                invalid={fieldState.invalid}
                error={fieldState.error?.message}
                errorId={`${formId}-port-error`}
              >
                <MonoInput
                  id={`${formId}-port`}
                  type="number"
                  placeholder="22"
                  min={1}
                  max={65535}
                  className="tabular-nums"
                  disabled={submitting}
                  aria-invalid={fieldState.invalid}
                  aria-describedby={fieldState.error?.message ? `${formId}-port-error` : undefined}
                  name={field.name}
                  ref={field.ref}
                  onBlur={field.onBlur}
                  value={field.value}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    field.onChange(Number.isFinite(n) ? n : 0)
                  }}
                />
              </FormFieldRow>
            )}
          />

          <FormTextField
            label={t('ui.hostKeys.fingerprintLabel')}
            {...form.register('fingerprint')}
            mono
            error={form.formState.errors.fingerprint?.message}
            description={
              <FieldDescription>
                <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>
              </FieldDescription>
            }
            placeholder="SHA256:"
            autoComplete="off"
            disabled={submitting}
            required
          />
        </FieldGroup>
      </form>
    </StandardDialog>
  )
}
