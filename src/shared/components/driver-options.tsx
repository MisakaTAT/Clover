import { Plus, Trash2 } from 'lucide-react'
import { useFieldArray, useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { MonoInput } from '@/shared/components/mono-input'
import { translateIssue } from '@/shared/lib/form-validation'
import { Button } from '@/shared/ui/button'
import { FieldTitle } from '@/shared/ui/field'

interface DriverOptionsProps {
  disabled: boolean
  suggestParent?: boolean
}

export function DriverOptions({ disabled, suggestParent }: DriverOptionsProps) {
  const { t } = useTranslation()
  const form = useFormContext<{ options: { key: string; value: string }[] }>()
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'options' })
  const errors = form.formState.errors.options
  const title = t('ui.docker.driverOptions')
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <FieldTitle>{title}</FieldTitle>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => append({ key: '', value: '' })}
        >
          <Plus />
          {t('ui.run.addEntry')}
        </Button>
      </div>
      {fields.map((field, index) => {
        const label = t('ui.run.removeEntry', { section: title, index: String(index + 1) })
        const rowError = errors?.[index]?.key?.message ?? errors?.[index]?.value?.message
        return (
          <div key={field.id} className="grid gap-1">
            <div className="grid grid-cols-[1fr_2fr_auto] items-center gap-2">
              <MonoInput
                {...form.register(`options.${index}.key`)}
                aria-label={t('ui.docker.optionKey')}
                aria-invalid={!!errors?.[index]?.key}
                placeholder={suggestParent ? 'parent' : t('ui.docker.optionKey')}
                disabled={disabled}
              />
              <MonoInput
                {...form.register(`options.${index}.value`)}
                aria-label={t('ui.docker.optionValue')}
                aria-invalid={!!errors?.[index]?.value}
                placeholder={suggestParent ? 'eth0' : t('ui.docker.optionValue')}
                disabled={disabled}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={disabled}
                aria-label={label}
                title={label}
                onClick={() => remove(index)}
              >
                <Trash2 />
              </Button>
            </div>
            {rowError && (
              <p role="alert" className="text-xs text-destructive">
                {translateIssue(rowError)}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
