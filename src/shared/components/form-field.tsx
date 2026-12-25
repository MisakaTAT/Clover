import { useId, type ComponentProps, type ReactNode } from 'react'
import { MonoInput } from '@/shared/components/mono-input'
import { PasswordInput } from '@/shared/components/password-input'
import { Field, FieldContent, FieldLabel, FieldTitle } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { cn } from '@/shared/lib/utils'

type FieldVariant = 'label' | 'title'

interface FormFieldRowProps extends ComponentProps<typeof Field> {
  label: ReactNode
  htmlFor?: string
  required?: boolean
  invalid?: boolean
  variant?: FieldVariant
  contentClassName?: string
  labelClassName?: string
  description?: ReactNode
  children: ReactNode
}

export function FormFieldRow({
  label,
  htmlFor,
  required = false,
  invalid = false,
  variant = 'label',
  className,
  contentClassName,
  labelClassName,
  description,
  children,
  ...props
}: FormFieldRowProps) {
  const labelContent = (
    <>
      {label}
      {required && <span aria-hidden="true">*</span>}
    </>
  )
  const labelStyle = cn('gap-0.5', labelClassName)

  return (
    <Field data-invalid={invalid} className={className} {...props}>
      {variant === 'label' && (
        <FieldLabel htmlFor={htmlFor} className={labelStyle}>
          {labelContent}
        </FieldLabel>
      )}
      <FieldContent className={contentClassName}>
        {variant === 'title' && <FieldTitle className={labelStyle}>{labelContent}</FieldTitle>}
        {children}
        {description}
      </FieldContent>
    </Field>
  )
}

type FormTextFieldProps = ComponentProps<typeof Input> &
  Pick<FormFieldRowProps, 'label' | 'invalid' | 'description'> & { placeholder: string; mono?: boolean }

export function FormTextField({
  label,
  required,
  invalid,
  description,
  id,
  type,
  placeholder,
  mono,
  ...props
}: FormTextFieldProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const inputProps = { ...props, placeholder, id: inputId, 'aria-invalid': invalid }
  return (
    <FormFieldRow label={label} htmlFor={inputId} required={required} invalid={invalid} description={description}>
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
