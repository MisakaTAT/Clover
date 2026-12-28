import { useId, type ComponentProps, type ReactNode } from 'react'
import { MonoInput } from '@/shared/components/mono-input'
import { PasswordInput } from '@/shared/components/password-input'
import { translateIssue } from '@/shared/lib/form-validation'
import { Field, FieldContent, FieldLabel, FieldTitle } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { cn } from '@/shared/lib/utils'

type FieldVariant = 'label' | 'title'

interface FormFieldRowProps extends ComponentProps<typeof Field> {
  label: ReactNode
  htmlFor?: string
  required?: boolean
  invalid?: boolean
  error?: string
  errorId?: string
  variant?: FieldVariant
  contentClassName?: string
  labelClassName?: string
  labelAction?: ReactNode
  description?: ReactNode
  children: ReactNode
}

export function FormFieldRow({
  label,
  htmlFor,
  required = false,
  invalid = false,
  error,
  errorId,
  variant = 'label',
  className,
  contentClassName,
  labelClassName,
  labelAction,
  description,
  children,
  ...props
}: FormFieldRowProps) {
  const isInvalid = invalid || Boolean(error)
  const labelContent = (
    <>
      {label}
      {required && <span aria-hidden="true">*</span>}
    </>
  )
  const labelStyle = cn('gap-0.5', labelClassName)

  return (
    <Field data-invalid={isInvalid} className={className} {...props}>
      {variant === 'label' &&
        (labelAction ? (
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor={htmlFor} className={labelStyle}>
              {labelContent}
            </FieldLabel>
            {labelAction}
          </div>
        ) : (
          <FieldLabel htmlFor={htmlFor} className={labelStyle}>
            {labelContent}
          </FieldLabel>
        ))}
      <FieldContent className={contentClassName}>
        {variant === 'title' && <FieldTitle className={labelStyle}>{labelContent}</FieldTitle>}
        {children}
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {translateIssue(error)}
          </p>
        ) : null}
        {description}
      </FieldContent>
    </Field>
  )
}

type FormTextFieldProps = ComponentProps<typeof Input> &
  Pick<FormFieldRowProps, 'label' | 'invalid' | 'error' | 'description'> & { placeholder: string; mono?: boolean }

export function FormTextField({
  label,
  required,
  invalid,
  error,
  description,
  id,
  type,
  placeholder,
  mono,
  'aria-describedby': ariaDescribedBy,
  ...props
}: FormTextFieldProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const isInvalid = invalid || Boolean(error)
  const errorId = error ? `${inputId}-error` : undefined
  const describedBy = [ariaDescribedBy, errorId].filter(Boolean).join(' ') || undefined
  const inputProps = {
    ...props,
    placeholder,
    id: inputId,
    'aria-invalid': isInvalid,
    'aria-describedby': describedBy,
  }
  return (
    <FormFieldRow
      label={label}
      htmlFor={inputId}
      required={required}
      invalid={isInvalid}
      error={error}
      errorId={errorId}
      description={description}
    >
      {type === 'password' ? (
        <PasswordInput {...inputProps} />
      ) : mono ? (
        <MonoInput {...inputProps} type={type} />
      ) : (
        <Input {...inputProps} type={type} />
      )}
    </FormFieldRow>
  )
}
