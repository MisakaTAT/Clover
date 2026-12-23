import type { ComponentProps, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2, type LucideIcon } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { FieldTitle, FieldDescription, FieldLabel } from '@/shared/ui/field'
import { Textarea } from '@/shared/ui/textarea'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { cn } from '@/shared/lib/utils'
import {
  SECTION_SHELL,
  SECTION_TITLE,
  SECTION_HINT,
  FIELD_SHELL,
  CHECK_ROW,
  RADIO_ROW,
} from '@/features/containers/ui/run-container/form-styles'

function SectionTitle({ className, invalid, ...props }: ComponentProps<typeof FieldTitle> & { invalid?: boolean }) {
  return <FieldTitle className={cn(SECTION_TITLE, invalid ? 'text-destructive' : null, className)} {...props} />
}

export function SectionHint({ className, ...props }: ComponentProps<typeof FieldDescription>) {
  return <FieldDescription className={cn(SECTION_HINT, className)} {...props} />
}

interface FormSectionProps {
  title?: ReactNode
  invalid?: boolean
  action?: ReactNode
  hint?: ReactNode
  children: ReactNode
}

export function FormSection({ title, invalid, action, hint, children }: FormSectionProps) {
  return (
    <div className={SECTION_SHELL}>
      {title ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <SectionTitle invalid={invalid}>{title}</SectionTitle>
          {action}
        </div>
      ) : null}
      {hint ? <SectionHint className="nth-last-2:mt-0">{hint}</SectionHint> : null}
      {children}
    </div>
  )
}

interface SettingRowProps {
  icon: LucideIcon
  label: string
  htmlFor?: string
  children: ReactNode
}
export function SettingRow({ icon: Icon, label, htmlFor, children }: SettingRowProps) {
  const Label = htmlFor ? 'label' : 'div'
  return (
    <div className="grid gap-2 @3xl:grid-cols-[8.5rem_minmax(0,1fr)] @3xl:gap-4">
      <Label htmlFor={htmlFor} className="flex items-center gap-2.5 self-start text-sm font-medium @3xl:min-h-8">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {label}
      </Label>
      <div className="min-w-0 space-y-2.5">{children}</div>
    </div>
  )
}

interface StackFieldProps {
  label: ReactNode
  htmlFor?: string
  invalid?: boolean
  children: ReactNode
}

export function StackField({ label, htmlFor, invalid, children }: StackFieldProps) {
  return (
    <div className={FIELD_SHELL}>
      <FieldLabel htmlFor={htmlFor} className={invalid ? 'text-destructive' : undefined}>
        {label}
      </FieldLabel>
      {children}
    </div>
  )
}

interface CheckRowProps {
  checked: boolean
  onCheckedChange: (next: boolean) => void
  children: ReactNode
}

export function CheckRow({ checked, onCheckedChange, children }: CheckRowProps) {
  return (
    <label className={CHECK_ROW}>
      <Checkbox checked={checked} onCheckedChange={(c) => onCheckedChange(c === true)} />
      <span>{children}</span>
    </label>
  )
}

interface KeyValueEditorProps {
  title: string
  hint?: ReactNode
  fields: Array<{ id: string }>
  invalid?: boolean
  onAdd: () => void
  onRemove: (index: number) => void
  renderKeyInput: (index: number) => ReactNode
  renderValueInput: (index: number) => ReactNode
}

export function KeyValueEditor({
  title,
  hint,
  fields,
  invalid,
  onAdd,
  onRemove,
  renderKeyInput,
  renderValueInput,
}: KeyValueEditorProps) {
  const { t } = useTranslation()
  return (
    <FormSection
      title={title}
      invalid={invalid}
      action={
        <Button type="button" variant="ghost" size="sm" className="gap-1 px-2 text-primary" onClick={onAdd}>
          <Plus className="size-3" />
          {t('ui.run.addEntry')}
        </Button>
      }
      hint={hint}
    >
      {fields.length > 0 && (
        <div className="space-y-2">
          {fields.map((row, i) => (
            <div key={row.id} className="flex flex-row items-center gap-2">
              <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
                {renderKeyInput(i)}
                {renderValueInput(i)}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0 text-muted-foreground hover:text-red-500"
                onClick={() => onRemove(i)}
                aria-label={t('ui.run.removeEntry', { section: title, index: String(i + 1) })}
                title={t('ui.run.removeEntry', { section: title, index: String(i + 1) })}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
    </FormSection>
  )
}

interface ArgListEditorProps {
  title: string
  hint?: ReactNode
  mode: 'raw' | 'args'
  onModeChange: (mode: 'raw' | 'args') => void
  rawValue: string
  onRawChange: (value: string) => void
  rawPlaceholder: string
  fields: Array<{ id: string }>
  onAddArg: () => void
  onRemoveArg: (index: number) => void
  renderArgInput: (index: number) => ReactNode
}

export function ArgListEditor({
  title,
  hint,
  mode,
  onModeChange,
  rawValue,
  onRawChange,
  rawPlaceholder,
  fields,
  onAddArg,
  onRemoveArg,
  renderArgInput,
}: ArgListEditorProps) {
  const { t } = useTranslation()
  return (
    <FormSection
      title={title}
      hint={hint}
      action={
        <RadioGroup
          value={mode}
          onValueChange={(value) => onModeChange(value as 'raw' | 'args')}
          className="flex w-fit flex-wrap gap-x-4 gap-y-1"
        >
          <label className={RADIO_ROW}>
            <RadioGroupItem value="raw" />
            <span>{t('ui.run.rawCommand')}</span>
          </label>
          <label className={RADIO_ROW}>
            <RadioGroupItem value="args" />
            <span>{t('ui.run.argList')}</span>
          </label>
        </RadioGroup>
      }
    >
      {mode === 'raw' ? (
        <Textarea
          aria-label={title}
          value={rawValue}
          onChange={(e) => onRawChange(e.target.value)}
          placeholder={rawPlaceholder}
          rows={3}
        />
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" className="gap-1 px-2 text-primary" onClick={onAddArg}>
              <Plus className="size-3" />
              {t('ui.run.addArg')}
            </Button>
          </div>
          {fields.length === 0 ? (
            <SectionHint>{t('ui.run.noArgs')}</SectionHint>
          ) : (
            <div className="space-y-2">
              {fields.map((row, i) => (
                <div key={row.id} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">{renderArgInput(i)}</div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="shrink-0 text-muted-foreground hover:text-red-500"
                    onClick={() => onRemoveArg(i)}
                    aria-label={t('ui.run.removeArg', { section: title, index: String(i + 1) })}
                    title={t('ui.run.removeArg', { section: title, index: String(i + 1) })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </FormSection>
  )
}
