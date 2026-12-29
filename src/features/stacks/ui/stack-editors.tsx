import { useState, type ChangeEvent } from 'react'
import { FolderOpen, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getErrorCode, getErrorDescription } from '@/shared/lib/errors'
import { pickDirectory } from '@/shared/lib/file-dialogs'
import { CodeViewer } from '@/shared/components/code-viewer'
import { DialogPresence } from '@/shared/components/dialog-presence'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import { MonoInput, MonoTextarea } from '@/shared/components'
import { PasswordInput } from '@/shared/components/password-input'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import { resolveEnv, serializeEnv, validStackName, type EnvDraft } from '@/features/stacks/model/env-vars'
import { HostDirPickerDialog } from '@/features/stacks/ui/host-dir-picker-dialog'
import type { StackEnvVar } from '@/types/app-bindings'

export function StackNameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation()
  const invalid = !validStackName(value)
  return (
    <label className="grid gap-1.5 text-sm">
      {t('ui.stacks.name')}
      <Input
        required
        placeholder="my-stack"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!value && invalid}
      />
      {value && invalid && (
        <span className="text-xs text-destructive">{t('backend.errors.stack.name_invalid.message')}</span>
      )}
    </label>
  )
}

export function StackPaths({
  envId,
  isLocal = false,
  directory,
  file,
  setDirectory,
  setFile,
  adopting = false,
}: {
  envId?: string
  isLocal?: boolean
  directory: string
  file: string
  setDirectory: (value: string) => void
  setFile: (value: string) => void
  adopting?: boolean
}) {
  const { t } = useTranslation()
  const [picking, setPicking] = useState(false)

  async function browse() {
    if (isLocal) {
      const picked = await pickDirectory({ defaultPath: directory.trim() || undefined })
      if (typeof picked === 'string' && picked) setDirectory(picked)
      return
    }
    setPicking(true)
  }

  return (
    <>
      <div className={cn('grid text-sm', adopting ? 'gap-5' : 'grid-cols-[3fr_2fr] gap-3')}>
        <label className="grid gap-1.5">
          {t('ui.stacks.directory')}
          <div className="flex items-center gap-1.5">
            <MonoInput
              className="min-w-0 flex-1"
              value={directory}
              required={adopting}
              placeholder={adopting ? t('ui.stacks.missingDirectory') : t('ui.common.default')}
              onChange={(e) => setDirectory(e.target.value)}
            />
            {envId && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label={t('ui.stacks.browseDir')}
                title={t('ui.stacks.browseDir')}
                onClick={() => void browse()}
              >
                <FolderOpen className="size-4" />
              </Button>
            )}
          </div>
        </label>
        <label className="grid gap-1.5">
          {t('ui.stacks.file')}
          <MonoInput
            value={file}
            placeholder={adopting ? t('ui.stacks.autoFile') : 'docker-compose.yml'}
            onChange={(e) => setFile(e.target.value)}
          />
        </label>
      </div>
      <DialogPresence>
        {picking && envId && (
          <HostDirPickerDialog
            envId={envId}
            initialPath={directory}
            requireCompose={adopting}
            onSelect={(selected, detectedFile, explicitFile) => {
              setDirectory(selected)
              if (detectedFile && (explicitFile || !file.trim())) setFile(detectedFile)
            }}
            onClose={() => setPicking(false)}
          />
        )}
      </DialogPresence>
    </>
  )
}

export function ComposeEditor({
  value,
  onChange,
  compact = false,
  borderless = false,
  readOnly = false,
  error,
}: {
  value: string
  onChange: (value: string) => void
  compact?: boolean
  borderless?: boolean
  readOnly?: boolean
  error?: unknown
}) {
  const { t } = useTranslation()
  // The host validates the full Compose document, including YAML merges, on save.
  const warning =
    getErrorCode(error) === 'stack.compose_yaml_invalid'
      ? [t('backend.errors.stack.compose_yaml_invalid.message'), getErrorDescription(error)].filter(Boolean).join(' ')
      : ''
  return (
    <div className={cn('flex flex-col gap-2', !compact && 'min-h-0 flex-1')}>
      <div className={cn('overflow-hidden', !borderless && 'rounded-lg border', compact ? 'h-55' : 'min-h-0 flex-1')}>
        <CodeViewer
          language="yaml"
          value={value}
          onChange={(next) => onChange(next ?? '')}
          height="100%"
          options={{
            readOnly,
            tabSize: 2,
            padding: { top: 10 },
          }}
        />
      </div>
      {warning && (
        <p
          role="alert"
          className={cn(
            'max-h-24 overflow-y-auto overscroll-contain text-xs wrap-anywhere text-destructive select-text',
            borderless ? 'border-t bg-destructive/5 px-3 py-2' : '-mr-3 pr-3'
          )}
        >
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
          <MonoTextarea
            placeholder="KEY=value"
            className={cn(fill ? 'field-sizing-fixed min-h-0 flex-1 resize-none' : 'min-h-56')}
            aria-label={t('ui.stacks.raw')}
            value={raw}
            onChange={(e) => onChange({ vars, raw: e.target.value })}
          />
        </>
      ) : (
        <div className={cn('@container space-y-3', fill && '-m-1 min-h-0 flex-1 overflow-y-auto p-1')}>
          {vars.map((entry, index) => {
            const valueProps = {
              'aria-label': t('ui.stacks.value'),
              placeholder: t('ui.stacks.value'),
              autoComplete: 'off',
              value: entry.value,
              onChange: (event: ChangeEvent<HTMLInputElement>) => update(index, { value: event.target.value }),
            }
            return (
              <div
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 @md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto_auto]"
              >
                <MonoInput
                  className="col-span-full @md:col-span-1"
                  aria-label={t('ui.stacks.key')}
                  placeholder={t('ui.stacks.key')}
                  value={entry.key}
                  onChange={(e) => update(index, { key: e.target.value })}
                />
                {entry.secret ? (
                  <PasswordInput
                    {...valueProps}
                    revealLabel="value"
                    visible={visible === index}
                    onVisibleChange={(show) => setVisible(show ? index : null)}
                  />
                ) : (
                  <MonoInput {...valueProps} />
                )}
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
