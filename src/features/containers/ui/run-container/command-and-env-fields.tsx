import { Controller, useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { Input } from '@/shared/ui/input'

import { KeyValueEditor, ArgListEditor } from '@/features/containers/ui/run-container/form-editors'

function emptyKeyValueRow() {
  return { key: '', value: '' }
}

function emptyArgRow() {
  return { value: '' }
}

export function CommandAndEnvFields({ form }: { form: UseFormReturn<RunContainerFormValues> }) {
  const { t } = useTranslation()
  const {
    control,
    setValue,
    formState: { errors },
  } = form
  const [commandMode, commandText, entrypointMode, entrypointText] = useWatch({
    control,
    name: ['commandMode', 'commandText', 'entrypointMode', 'entrypointText'],
  })
  const { fields: envFields, append: appendEnv, remove: removeEnv } = useFieldArray({ control, name: 'envEntries' })
  const {
    fields: labelFields,
    append: appendLabel,
    remove: removeLabel,
  } = useFieldArray({ control, name: 'labelEntries' })
  const {
    fields: commandArgFields,
    append: appendCommandArg,
    remove: removeCommandArg,
  } = useFieldArray({ control, name: 'commandArgs' })
  const {
    fields: entrypointArgFields,
    append: appendEntrypointArg,
    remove: removeEntrypointArg,
  } = useFieldArray({ control, name: 'entrypointArgs' })

  return (
    <>
      {/* 启动命令 & 入口 */}
      <ArgListEditor
        title={t('ui.run.cmdTitle')}
        mode={commandMode}
        onModeChange={(mode) => setValue('commandMode', mode)}
        rawValue={commandText}
        onRawChange={(value) => setValue('commandText', value)}
        rawPlaceholder={t('ui.run.cmdPlaceholder')}
        hint={t('ui.run.cmdHint')}
        fields={commandArgFields}
        onAddArg={() => appendCommandArg(emptyArgRow())}
        onRemoveArg={removeCommandArg}
        renderArgInput={(index) => (
          <Controller
            control={control}
            name={`commandArgs.${index}.value`}
            render={({ field, fieldState }) => (
              <Input
                {...field}
                placeholder={index === 0 ? t('ui.run.cmdArg0') : t('ui.run.cmdArgN')}
                aria-invalid={fieldState.invalid}
              />
            )}
          />
        )}
      />

      <ArgListEditor
        title={t('ui.run.entrypointTitle')}
        mode={entrypointMode}
        onModeChange={(mode) => setValue('entrypointMode', mode)}
        rawValue={entrypointText}
        onRawChange={(value) => setValue('entrypointText', value)}
        rawPlaceholder={t('ui.run.entrypointPlaceholder')}
        hint={t('ui.run.entrypointHint')}
        fields={entrypointArgFields}
        onAddArg={() => appendEntrypointArg(emptyArgRow())}
        onRemoveArg={removeEntrypointArg}
        renderArgInput={(index) => (
          <Controller
            control={control}
            name={`entrypointArgs.${index}.value`}
            render={({ field, fieldState }) => (
              <Input
                {...field}
                placeholder={index === 0 ? t('ui.run.entrypointArg0') : t('ui.run.entrypointArgN')}
                aria-invalid={fieldState.invalid}
              />
            )}
          />
        )}
      />

      {/* 标签 & 环境变量 */}
      <KeyValueEditor
        title={t('ui.run.labelsTitle')}
        hint={t('ui.run.labelsHint')}
        fields={labelFields}
        invalid={Boolean(errors.labelEntries)}
        onAdd={() => appendLabel(emptyKeyValueRow())}
        onRemove={removeLabel}
        renderKeyInput={(index) => (
          <Controller
            control={control}
            name={`labelEntries.${index}.key`}
            render={({ field, fieldState }) => <Input {...field} placeholder="app" aria-invalid={fieldState.invalid} />}
          />
        )}
        renderValueInput={(index) => (
          <Controller
            control={control}
            name={`labelEntries.${index}.value`}
            render={({ field, fieldState }) => (
              <Input {...field} placeholder="clover" aria-invalid={fieldState.invalid} />
            )}
          />
        )}
      />

      <KeyValueEditor
        title={t('ui.run.envTitle')}
        hint={t('ui.run.envHint')}
        fields={envFields}
        invalid={Boolean(errors.envEntries)}
        onAdd={() => appendEnv(emptyKeyValueRow())}
        onRemove={removeEnv}
        renderKeyInput={(index) => (
          <Controller
            control={control}
            name={`envEntries.${index}.key`}
            render={({ field, fieldState }) => <Input {...field} placeholder="TZ" aria-invalid={fieldState.invalid} />}
          />
        )}
        renderValueInput={(index) => (
          <Controller
            control={control}
            name={`envEntries.${index}.value`}
            render={({ field, fieldState }) => (
              <Input {...field} placeholder="Asia/Shanghai" aria-invalid={fieldState.invalid} />
            )}
          />
        )}
      />
    </>
  )
}
