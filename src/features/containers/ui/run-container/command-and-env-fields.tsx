import { Controller, useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from '@/shared/components/toast'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { OptionGrid, Toggle } from '@/features/containers/ui/run-container/option-fields'
import { Input } from '@/shared/ui/input'
import { isSensitive } from '@/features/containers/lib/container-workbench'
import { joinArguments, splitArguments } from '@/features/containers/lib/shell-arguments'
import { KeyValueEditor, ArgListEditor, FormSection } from '@/features/containers/ui/run-container/form-editors'

type Form = UseFormReturn<RunContainerFormValues>

function ArgumentFields({ form, entrypoint = false }: { form: Form; entrypoint?: boolean }) {
  const { t } = useTranslation()
  const { control, setValue, getValues } = form
  const args = entrypoint ? 'entrypointArgs' : 'commandArgs'
  const text = entrypoint ? 'entrypointText' : 'commandText'
  const mode = entrypoint ? 'entrypointMode' : 'commandMode'
  const { fields, append, remove, replace } = useFieldArray({ control, name: args })
  const raw = useWatch({ control, name: text })
  const selected = useWatch({ control, name: mode })
  return (
    <ArgListEditor
      title={entrypoint ? t('ui.run.entrypointTitle') : t('ui.run.cmdTitle')}
      mode={selected}
      onModeChange={(next) => {
        if (next === selected) return
        if (next === 'args') {
          try {
            replace(splitArguments(raw).map((value) => ({ value })))
          } catch {
            toast.warning(t('ui.run.invalidQuotes'))
            return
          }
        } else setValue(text, joinArguments(getValues(args)), { shouldDirty: true })
        setValue(mode, next, { shouldDirty: true, shouldValidate: true })
      }}
      rawValue={raw}
      onRawChange={(value) => setValue(text, value, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })}
      rawPlaceholder={entrypoint ? t('ui.run.entrypointPlaceholder') : t('ui.run.cmdPlaceholder')}
      hint={entrypoint ? t('ui.run.entrypointHint') : t('ui.run.cmdHint')}
      fields={fields}
      onAddArg={() => append({ value: '' })}
      onRemoveArg={remove}
      renderArgInput={(index) => (
        <Controller
          control={control}
          name={`${args}.${index}.value`}
          render={({ field }) => (
            <Input
              {...field}
              placeholder={
                entrypoint
                  ? t(index === 0 ? 'ui.run.entrypointArg0' : 'ui.run.entrypointArgN')
                  : t(index === 0 ? 'ui.run.cmdArg0' : 'ui.run.cmdArgN')
              }
            />
          )}
        />
      )}
    />
  )
}

function EntryFields({ form, labels = false }: { form: Form; labels?: boolean }) {
  const { t } = useTranslation()
  const name = labels ? 'labelEntries' : 'envEntries'
  const {
    control,
    formState: { errors },
  } = form
  const { fields, append, remove } = useFieldArray({ control, name })
  const rows = useWatch({ control, name })
  return (
    <KeyValueEditor
      title={labels ? t('ui.run.labelsTitle') : t('ui.run.envTitle')}
      fields={fields}
      invalid={Boolean(errors[name])}
      onAdd={() => append({ key: '', value: '' })}
      onRemove={remove}
      renderKeyInput={(index) => (
        <Controller
          control={control}
          name={`${name}.${index}.key`}
          render={({ field, fieldState }) => (
            <Input {...field} placeholder={labels ? 'app' : 'TZ'} aria-invalid={fieldState.invalid} />
          )}
        />
      )}
      renderValueInput={(index) => (
        <Controller
          control={control}
          name={`${name}.${index}.value`}
          render={({ field }) => (
            <Input
              {...field}
              type={isSensitive(rows[index]?.key ?? '') ? 'password' : 'text'}
              autoComplete="off"
              placeholder={labels ? 'clover' : 'Asia/Shanghai'}
            />
          )}
        />
      )}
    />
  )
}

export function EnvFields({ form }: { form: Form }) {
  return (
    <>
      <EntryFields form={form} />
      <EntryFields form={form} labels />
    </>
  )
}

export function CommandFields({ form }: { form: Form }) {
  return (
    <>
      <FormSection>
        <OptionGrid form={form} fields={['user', 'workingDir', 'hostname', 'stopSignal', 'stopTimeout', 'attach']} />
        <div className="flex flex-wrap gap-x-6 gap-y-3 pt-1">
          <Toggle form={form} name="tty" />
          <Toggle form={form} name="openStdin" />
          <Toggle form={form} name="init" />
        </div>
      </FormSection>
      <ArgumentFields form={form} />
      <ArgumentFields form={form} entrypoint />
    </>
  )
}
