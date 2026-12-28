import { Controller, useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { MonoInput } from '@/shared/components'
import { OptionGrid, Toggle, PairFields } from '@/features/containers/ui/run-container/option-fields'
import { joinArguments, splitArguments } from '@/features/containers/lib/shell-arguments'
import { ArgListEditor, FormSection } from '@/features/containers/ui/run-container/form-editors'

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
  const error = form.formState.errors[text]?.message
  return (
    <ArgListEditor
      title={entrypoint ? t('ui.run.entrypointTitle') : t('ui.run.cmdTitle')}
      mode={selected}
      error={error}
      onModeChange={(next) => {
        if (next === selected) return
        if (next === 'args') {
          try {
            replace(splitArguments(raw).map((value) => ({ value })))
            form.clearErrors(text)
          } catch {
            form.setError(text, { message: t('ui.run.invalidQuotes') })
            return
          }
        } else {
          form.clearErrors(text)
          setValue(text, joinArguments(getValues(args)), { shouldDirty: true })
        }
        setValue(mode, next, { shouldDirty: true, shouldValidate: true })
      }}
      rawValue={raw}
      onRawChange={(value) =>
        setValue(text, value, { shouldDirty: true, shouldValidate: form.formState.isSubmitted || !!error })
      }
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
            <MonoInput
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

export function EnvFields({ form }: { form: Form }) {
  return (
    <>
      <PairFields form={form} name="envEntries" maskSensitive />
      <PairFields form={form} name="labelEntries" maskSensitive />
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
