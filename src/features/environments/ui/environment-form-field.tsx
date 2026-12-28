import type { ReactNode } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { FolderOpen } from 'lucide-react'
import { MonoInput, MonoTextarea } from '@/shared/components'
import { FormFieldRow } from '@/shared/components/form-field'
import { PasswordInput } from '@/shared/components/password-input'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { cn } from '@/shared/lib/utils'
import type { EnvironmentFormValues } from '@/features/environments/model/environment-schema'
import type { EnvironmentFieldSetter, EnvironmentGroup } from '@/features/environments/ui/environment-form-config'

export function EnvironmentGroupPanel({
  id,
  group,
  active,
  children,
}: {
  id: string
  group: EnvironmentGroup
  active: EnvironmentGroup
  children: ReactNode
}) {
  return (
    <section
      id={id + group}
      hidden={active !== group}
      aria-labelledby={id + group + '-tab'}
      className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4 text-compact motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 sm:p-5"
    >
      {children}
    </section>
  )
}

interface EnvironmentFormFieldProps {
  id: string
  form: UseFormReturn<EnvironmentFormValues>
  name: keyof EnvironmentFormValues
  label: string
  placeholder: string
  action?: ReactNode
  initialImport?: boolean
  onSetField: EnvironmentFieldSetter
  onBrowseKeyPath?: () => void
}

export function EnvironmentFormField({
  id,
  form,
  name,
  label,
  placeholder,
  action,
  initialImport,
  onSetField,
  onBrowseKeyPath,
}: EnvironmentFormFieldProps) {
  const { t } = useTranslation()
  const message = form.formState.errors[name]?.message
  const inputId = id + name
  const errorId = inputId + '-error'
  const inputProps = {
    ...form.register(name, {
      onChange: name === 'proxy_url' || name === 'proxy_username' ? () => onSetField('proxy_password', '') : undefined,
    }),
    id: inputId,
    'aria-invalid': !!message,
    'aria-describedby': message ? errorId : undefined,
  }
  const secret = name === 'password' || name === 'passphrase' || name === 'sudo_password' || name === 'proxy_password'
  const humanField = name === 'name' || name === 'group_name' || name === 'tags'
  const FieldInput = humanField ? Input : MonoInput

  return (
    <FormFieldRow
      label={label}
      htmlFor={inputId}
      labelAction={action}
      invalid={!!message}
      error={message}
      errorId={errorId}
      className="min-w-0 content-start gap-1.5 text-compact"
      labelClassName={cn(
        'font-medium',
        name === 'name' || name === 'docker_host_override' ? 'text-sm font-semibold' : 'text-xs text-muted-foreground'
      )}
    >
      {name.endsWith('_pem') ? (
        <MonoTextarea
          {...inputProps}
          placeholder={placeholder}
          className="field-sizing-fixed h-20 resize-none text-xs md:text-xs"
          autoComplete="off"
        />
      ) : secret ? (
        <PasswordInput {...inputProps} placeholder={placeholder} />
      ) : (
        <div className="flex min-w-0 gap-2">
          <FieldInput
            {...inputProps}
            placeholder={placeholder}
            autoFocus={name === 'name' && !initialImport}
            inputMode={name === 'port' ? 'numeric' : undefined}
            className={name === 'port' ? 'tabular-nums' : undefined}
            autoComplete="off"
          />
          {name === 'key_path' && onBrowseKeyPath && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={t('ui.common.selectFile')}
              title={t('ui.common.selectFile')}
              onClick={onBrowseKeyPath}
            >
              <FolderOpen />
            </Button>
          )}
        </div>
      )}
    </FormFieldRow>
  )
}
