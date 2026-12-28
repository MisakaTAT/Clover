import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RegistryIcon } from '@/shared/lib/resource-icons'
import { commands, type CreateRegistryInput, type RegistrySummary } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { qk } from '@/shared/api/query-keys'
import { MonoInput } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { PasswordInput } from '@/shared/components/password-input'
import { Input } from '@/shared/ui/input'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { translateIssue } from '@/shared/lib/form-validation'
import { applyPreset, presets, registryFields, registrySchema } from '@/features/registries/model/registry-form'

type RegistryFieldKey = 'name' | 'server_address' | 'username' | 'password'

export function RegistryDialog({ row, close }: { row?: RegistrySummary; close: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const [fields, setFields] = useState(() => registryFields(row))
  const [errors, setErrors] = useState<Partial<Record<RegistryFieldKey, string>>>({})
  const save = useInvalidatingMutation({
    gcTime: 0,
    mutationFn: (input: CreateRegistryInput) =>
      row
        ? commands.updateRegistry(row.id, { ...input, password: input.password || null })
        : commands.createRegistry(input),
    invalidate: [qk.registries()],
    onSuccess: close,
  })
  return (
    <StandardDialog
      open
      onOpenChange={close}
      disableClose={save.isPending}
      icon={RegistryIcon}
      title={row ? t('ui.registries.edit') : t('ui.registries.add')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={save.isPending} onClick={close}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form="registry-form" disabled={save.isPending}>
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <form
        id="registry-form"
        noValidate
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault()
          const result = registrySchema(!!row).safeParse(fields)
          if (!result.success) {
            const next: Partial<Record<RegistryFieldKey, string>> = {}
            for (const issue of result.error.issues) {
              const key = issue.path[0]
              if (typeof key === 'string' && !next[key as RegistryFieldKey]) {
                next[key as RegistryFieldKey] = issue.message
              }
            }
            setErrors(next)
            return
          }
          setErrors({})
          save.mutate(result.data)
        }}
      >
        {!row && (
          <fieldset className="flex flex-wrap gap-1.5">
            <legend className="mb-2 font-medium">{t('ui.registries.presets')}</legend>
            {presets.map((p) => {
              const label = 'key' in p ? t(p.key) : p.label
              return (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  key={p.address}
                  onClick={() => {
                    setFields(applyPreset(p, label))
                    setErrors({})
                  }}
                >
                  {label}
                </Button>
              )
            })}
          </fieldset>
        )}
        {(
          [
            ['name', t('ui.common.name'), 'GitHub Container Registry'],
            ['server_address', t('ui.registries.address'), 'ghcr.io'],
            ['username', t('ui.registries.user'), 'octocat'],
            ['password', t('ui.registries.password'), t(row ? 'ui.registries.keep' : 'ui.placeholders.accessToken')],
          ] as const
        ).map(([key, label, placeholder]) => {
          const FieldInput = key === 'password' ? PasswordInput : key === 'name' ? Input : MonoInput
          const error = errors[key]
          const errorId = id + key + '-error'
          return (
            <div className="grid gap-1.5 font-medium" key={key}>
              <label htmlFor={id + key}>{label}</label>
              <FieldInput
                id={id + key}
                name={key}
                value={fields[key]}
                required={key !== 'password' || !row}
                aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined}
                autoComplete={key === 'password' ? 'new-password' : 'off'}
                placeholder={placeholder}
                onChange={(e) => {
                  setFields({ ...fields, [key]: e.target.value })
                  if (error) setErrors((prev) => ({ ...prev, [key]: undefined }))
                }}
              />
              {error && (
                <p id={errorId} role="alert" className="text-xs font-normal text-destructive">
                  {translateIssue(error)}
                </p>
              )}
            </div>
          )
        })}
        <label className="flex items-center gap-2">
          <Checkbox
            checked={fields.is_default}
            onCheckedChange={(checked) => setFields({ ...fields, is_default: checked })}
          />
          {t('ui.registries.makeDefault')}
        </label>
      </form>
    </StandardDialog>
  )
}
