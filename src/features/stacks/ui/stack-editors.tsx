import { useState } from 'react'
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useIsLightMode } from '@/app/theme'
import { getErrorCode, getErrorDescription } from '@/shared/lib/errors'
import { CodeViewer } from '@/shared/components/code-viewer'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { Textarea } from '@/shared/ui/textarea'
import { resolveEnv, serializeEnv, validStackName, type EnvDraft } from '@/features/stacks/model/env-vars'
import type { StackEnvVar } from '@/types/app-bindings'

export function StackNameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation()
  const invalid = !validStackName(value)
  return (
    <label className="grid gap-1.5 text-sm">
      {t('ui.stacks.name')}
      <Input required value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!value && invalid} />
      {value && invalid && (
        <span className="text-xs text-destructive">{t('backend.errors.stack.name_invalid.message')}</span>
      )}
    </label>
  )
}

export function StackPaths({
  directory,
  file,
  setDirectory,
  setFile,
  adopting = false,
}: {
  directory: string
  file: string
  setDirectory: (value: string) => void
  setFile: (value: string) => void
  adopting?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className={cn('grid text-sm', adopting ? 'gap-5' : 'grid-cols-[3fr_2fr] gap-3')}>
      <label className="grid gap-1.5">
        {t('ui.stacks.directory')}
        <Input
          value={directory}
          required={adopting}
          placeholder={adopting ? t('ui.stacks.missingDirectory') : t('ui.common.default')}
          onChange={(e) => setDirectory(e.target.value)}
        />
      </label>
      <label className="grid gap-1.5">
        {t('ui.stacks.file')}
        <Input
          value={file}
          placeholder={adopting ? t('ui.stacks.autoFile') : 'docker-compose.yml'}
          onChange={(e) => setFile(e.target.value)}
        />
      </label>
    </div>
  )
}

export function ComposeEditor({
  value,
  onChange,
  compact = false,
  readOnly = false,
  error,
}: {
  value: string
  onChange: (value: string) => void
  compact?: boolean
  readOnly?: boolean
  error?: unknown
}) {
  const light = useIsLightMode()
  const { t } = useTranslation()
  // The host validates the full Compose document, including YAML merges, on save.
  const warning =
    getErrorCode(error) === 'stack.compose_yaml_invalid'
      ? [t('backend.errors.stack.compose_yaml_invalid.message'), getErrorDescription(error)].filter(Boolean).join(' ')
      : ''
  return (
    <div className={cn('flex flex-col gap-2', !compact && 'min-h-0 flex-1')}>
      <div className={cn('overflow-hidden rounded-lg border', compact ? 'h-55' : 'min-h-0 flex-1')}>
        <CodeViewer
          language="yaml"
          theme={light ? 'vs' : 'vs-dark'}
          value={value}
          onChange={(next) => onChange(next ?? '')}
          height="100%"
          options={{
            readOnly,
            automaticLayout: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            tabSize: 2,
            fontSize: 13,
            padding: { top: 10 },
          }}
        />
      </div>
      {warning && (
        <p role="alert" className="max-h-24 overflow-auto text-xs wrap-anywhere text-destructive select-text">
          {warning}
        </p>
      )}
    </div>
  )
}

export function EnvEditor({
  draft,
  onChange,
  fill = false,
}: {
  draft: EnvDraft
  onChange: (draft: EnvDraft) => void
  fill?: boolean
}) {
  const { t } = useTranslation()
  const { raw, vars } = draft
  const result = resolveEnv(draft)
  const [visible, setVisible] = useState<number | null>(null)
  function update(index: number, patch: Partial<StackEnvVar>) {
    onChange({ vars: vars.map((v, i) => (i === index ? { ...v, ...patch } : v)) })
  }
  return (
    <div className={cn('flex flex-col gap-3', fill && 'h-full')}>
      <div className="flex flex-wrap items-center gap-2">
        <ButtonGroup aria-label={t('ui.stacks.env')}>
          <Button
            size="sm"
            variant="outline"
            className="aria-pressed:bg-muted aria-pressed:text-primary"
            aria-pressed={raw === undefined}
            disabled={raw !== undefined && !result.vars}
            onClick={() => {
              if (result.vars) onChange({ vars: result.vars })
            }}
          >
            {t('ui.stacks.structured')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="aria-pressed:bg-muted aria-pressed:text-primary"
            aria-pressed={raw !== undefined}
            disabled={raw === undefined && !result.vars}
            onClick={() => {
              setVisible(null)
              onChange({ vars, raw: raw ?? serializeEnv(vars) })
            }}
          >
            {t('ui.stacks.raw')}
          </Button>
        </ButtonGroup>
        {raw === undefined && (
          <Button
            size="sm"
            className="ml-auto"
            variant="outline"
            onClick={() => onChange({ vars: [...vars, { key: '', value: '', secret: false }] })}
          >
            <Plus />
            {t('ui.common.add')}
          </Button>
        )}
      </div>
      {raw !== undefined ? (
        <>
          <p className="text-xs text-muted-foreground">{t('ui.stacks.rawHint')}</p>
          <Textarea
            className={cn('font-mono', fill ? 'field-sizing-fixed min-h-0 flex-1 resize-none' : 'min-h-56')}
            spellCheck={false}
            aria-label={t('ui.stacks.raw')}
            value={raw}
            onChange={(e) => onChange({ vars, raw: e.target.value })}
          />
        </>
      ) : (
        <div className={cn('space-y-3', fill && '-m-1 min-h-0 flex-1 overflow-y-auto p-1')}>
          {vars.map((entry, index) => {
            const show = visible === index
            return (
              <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto_auto] items-center gap-2">
                <Input
                  aria-label={t('ui.stacks.key')}
                  placeholder={t('ui.stacks.key')}
                  value={entry.key}
                  onChange={(e) => update(index, { key: e.target.value })}
                />
                <div className="relative">
                  <Input
                    className="pr-9"
                    autoComplete="off"
                    type={entry.secret && !show ? 'password' : 'text'}
                    aria-label={t('ui.stacks.value')}
                    placeholder={t('ui.stacks.value')}
                    value={entry.value}
                    onChange={(e) => update(index, { value: e.target.value })}
                  />
                  {entry.secret && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="absolute top-0.5 right-1"
                      aria-label={t(show ? 'ui.stacks.hide' : 'ui.stacks.show')}
                      onClick={() => setVisible(show ? null : index)}
                    >
                      {show ? <EyeOff /> : <Eye />}
                    </Button>
                  )}
                </div>
                <label className="flex items-center gap-2 px-1 text-xs">
                  <Switch
                    size="sm"
                    checked={entry.secret}
                    onCheckedChange={(secret) => {
                      setVisible(null)
                      update(index, { secret })
                    }}
                  />
                  {t('ui.stacks.secret')}
                </label>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t('ui.common.delete')}
                  onClick={() => {
                    setVisible(null)
                    onChange({ vars: vars.filter((_, i) => index !== i) })
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            )
          })}
        </div>
      )}
      {result.errorLine && (
        <p role="alert" className="text-xs text-destructive">
          {t('ui.stacks.invalidLine', { line: result.errorLine })}
        </p>
      )}
    </div>
  )
}
