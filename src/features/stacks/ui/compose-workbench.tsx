import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, Code2, Columns2, LayoutGrid, Plus, ShieldCheck, Variable } from 'lucide-react'
import { addServiceToYaml, parseComposeYaml, SERVICE_SNIPPETS } from '@/features/stacks/model/compose-ast'
import { resolveEnv, type EnvDraft } from '@/features/stacks/model/env-vars'
import { useValidateStackConfig } from '@/features/stacks/api/use-stacks'
import { AddServiceMenu, ComposeVisualEditor } from '@/features/stacks/ui/compose-visual-editor'
import { ComposeEditor, EnvEditor } from '@/features/stacks/ui/stack-editors'
import { SegmentedControl } from '@/shared/components/segmented-control'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import type { StackConfigValidation } from '@/types/app-bindings'

export type WorkbenchMode = 'visual' | 'split' | 'code'

export function ComposeWorkbench({
  envId,
  stackId,
  yaml,
  onYamlChange,
  envDraft,
  onEnvChange,
  yamlError,
  readOnly = false,
  canValidateCli = true,
  defaultMode = 'split',
  toolbarExtra,
  className,
}: {
  envId: string
  stackId?: string
  yaml: string
  onYamlChange: (next: string) => void
  envDraft: EnvDraft
  onEnvChange: (next: EnvDraft) => void
  yamlError?: unknown
  readOnly?: boolean
  canValidateCli?: boolean
  defaultMode?: WorkbenchMode
  toolbarExtra?: ReactNode
  className?: string
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<WorkbenchMode>(defaultMode)
  const [envOpen, setEnvOpen] = useState(true)
  const [cliValidation, setCliValidation] = useState<StackConfigValidation | null>(null)
  const validateCli = useValidateStackConfig(envId)

  const parsed = useMemo(() => parseComposeYaml(yaml), [yaml])
  const envResult = useMemo(() => resolveEnv(envDraft), [envDraft])
  const definedVarSet = useMemo(() => new Set((envResult.vars ?? []).map((v) => v.key)), [envResult.vars])
  const undefinedVars = useMemo(
    () => parsed.requiredVars.filter((name) => !definedVarSet.has(name)),
    [parsed.requiredVars, definedVarSet]
  )

  const localIssueCount =
    (parsed.ok ? 0 : 1) +
    (envResult.errorLine ? 1 : 0) +
    undefinedVars.length +
    (cliValidation ? cliValidation.issues.length : 0)

  const hasHardError = !parsed.ok || Boolean(envResult.errorLine) || Boolean(cliValidation && !cliValidation.valid)

  function addMissingVars(keys: string[]) {
    const current = envResult.vars ?? envDraft.vars
    const existing = new Set(current.map((v) => v.key))
    const additions = keys
      .filter((key) => !existing.has(key))
      .map((key) => ({
        key,
        value: '',
        secret: /PASS|SECRET|TOKEN|KEY|AUTH|DSN/i.test(key),
      }))
    if (!additions.length) return
    onEnvChange({ vars: [...current, ...additions] })
    setEnvOpen(true)
  }

  function runCliCheck() {
    if (!envResult.vars) return
    validateCli.mutate(
      {
        compose_yaml: yaml,
        env_vars: envResult.vars,
        stack_id: stackId ?? null,
        run_cli: true,
      },
      { onSuccess: (res) => setCliValidation(res) }
    )
  }

  const modeOptions = [
    {
      value: 'visual' as const,
      label: (
        <>
          <LayoutGrid className="size-3.5" />
          <span className="hidden @lg:inline">{t('ui.stacks.workbench.visual')}</span>
        </>
      ),
    },
    {
      value: 'split' as const,
      label: (
        <>
          <Columns2 className="size-3.5" />
          <span className="hidden @lg:inline">{t('ui.stacks.workbench.split')}</span>
        </>
      ),
    },
    {
      value: 'code' as const,
      label: (
        <>
          <Code2 className="size-3.5" />
          <span className="hidden @lg:inline">{t('ui.stacks.workbench.code')}</span>
        </>
      ),
    },
  ]

  return (
    <div className={cn('@container flex min-h-0 flex-1 flex-col gap-3', className)}>
      {/* Workbench toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          aria-label={t('ui.stacks.workbench.mode')}
          value={mode}
          onValueChange={setMode}
          options={modeOptions}
        />
        <AddServiceMenu
          disabled={readOnly || !parsed.ok}
          onSelect={(key) => {
            setCliValidation(null)
            onYamlChange(addServiceToYaml(yaml, SERVICE_SNIPPETS[key]()))
          }}
        />

        {/* Diagnostics pill */}
        <Popover>
          <PopoverTrigger
            render={
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn(
                  'gap-1.5 text-xs',
                  hasHardError
                    ? 'border-destructive/40 text-destructive'
                    : localIssueCount > 0
                      ? 'border-warning/50 text-warning-foreground'
                      : 'text-muted-foreground'
                )}
              />
            }
          >
            {hasHardError || localIssueCount > 0 ? (
              <AlertTriangle className="size-3.5" />
            ) : (
              <CheckCircle2 className="size-3.5 text-success" />
            )}
            <span>
              {localIssueCount > 0
                ? t('ui.stacks.workbench.issuesCount', { count: localIssueCount })
                : t('ui.stacks.workbench.configValid')}
            </span>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <PopoverTitle>{t('ui.stacks.workbench.diagnostics')}</PopoverTitle>
              {canValidateCli && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={readOnly || validateCli.isPending || !envResult.vars}
                  onClick={runCliCheck}
                >
                  <ShieldCheck className="size-3.5" />
                  {t('ui.stacks.workbench.deepCheck')}
                </Button>
              )}
            </div>
            {!parsed.ok && parsed.error && (
              <p className="rounded bg-destructive/10 p-2 font-mono text-destructive">
                {parsed.error.line ? `L${parsed.error.line}: ` : ''}
                {parsed.error.message}
              </p>
            )}
            {envResult.errorLine && (
              <p className="rounded bg-destructive/10 p-2 text-destructive">
                {t('ui.stacks.invalidLine', { line: envResult.errorLine })}
              </p>
            )}
            {undefinedVars.length > 0 && (
              <div className="space-y-1.5 rounded border border-warning/30 bg-warning/5 p-2">
                <p className="font-medium text-warning-foreground">
                  {t('ui.stacks.workbench.undefinedVars', { count: undefinedVars.length })}
                </p>
                <div className="flex flex-wrap gap-1 font-mono">
                  {undefinedVars.map((name) => (
                    <span key={name} className="rounded bg-muted px-1.5 py-0.5">
                      {name}
                    </span>
                  ))}
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={readOnly}
                  onClick={() => addMissingVars(undefinedVars)}
                >
                  <Plus className="size-3.5" />
                  {t('ui.stacks.workbench.addMissingVars')}
                </Button>
              </div>
            )}
            {cliValidation && cliValidation.issues.length > 0 && (
              <ul className="space-y-1">
                {cliValidation.issues.map((issue, idx) => (
                  <li
                    key={idx}
                    className={cn(
                      'rounded p-1.5 font-mono',
                      issue.severity === 'error'
                        ? 'bg-destructive/10 text-destructive'
                        : 'bg-warning/10 text-warning-foreground'
                    )}
                  >
                    {issue.line ? `L${issue.line}: ` : ''}
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
            {localIssueCount === 0 && <p className="text-muted-foreground">{t('ui.stacks.workbench.noIssues')}</p>}
          </PopoverContent>
        </Popover>

        <Button
          type="button"
          size="sm"
          variant={envOpen ? 'secondary' : 'outline'}
          aria-pressed={envOpen}
          onClick={() => setEnvOpen((v) => !v)}
        >
          <Variable className="size-3.5" />
          <span>{t('ui.stacks.env')}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            ({envResult.vars?.length ?? envDraft.vars.length})
          </span>
          {undefinedVars.length > 0 && <span className="size-1.5 rounded-full bg-warning" />}
        </Button>

        {toolbarExtra && <div className="ml-auto flex items-center gap-2">{toolbarExtra}</div>}
      </div>

      {/* Main editor canvas */}
      <div
        className={cn(
          'grid min-h-0 flex-1 gap-3',
          mode === 'split'
            ? 'grid-cols-1 @4xl:grid-cols-2'
            : envOpen
              ? 'grid-cols-1 @4xl:grid-cols-[minmax(0,3fr)_minmax(20rem,2fr)]'
              : 'grid-cols-1'
        )}
      >
        {(mode === 'visual' || mode === 'split') && (
          <ComposeVisualEditor
            yaml={yaml}
            parsed={parsed}
            readOnly={readOnly}
            onChange={(next) => {
              setCliValidation(null)
              onYamlChange(next)
            }}
            className="min-h-0"
          />
        )}

        {(mode === 'code' || mode === 'split') && (
          <div className="flex min-h-0 flex-col gap-3">
            <ComposeEditor
              value={yaml}
              error={yamlError}
              readOnly={readOnly}
              onChange={(next) => {
                setCliValidation(null)
                onYamlChange(next)
              }}
            />
            {mode === 'split' && envOpen && (
              <div className="flex h-64 shrink-0 flex-col gap-2 overflow-hidden rounded-lg border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">.env · {t('ui.stacks.env')}</span>
                  {undefinedVars.length > 0 && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={readOnly}
                      onClick={() => addMissingVars(undefinedVars)}
                    >
                      <Plus className="size-3.5" />
                      {t('ui.stacks.workbench.addMissingVars')} ({undefinedVars.length})
                    </Button>
                  )}
                </div>
                <fieldset className="min-h-0 flex-1" disabled={readOnly}>
                  <EnvEditor draft={envDraft} onChange={onEnvChange} fill />
                </fieldset>
              </div>
            )}
          </div>
        )}

        {mode !== 'split' && envOpen && (
          <div className="flex min-h-0 flex-col gap-2 overflow-hidden rounded-lg border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">.env · {t('ui.stacks.env')}</span>
              {undefinedVars.length > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={readOnly}
                  onClick={() => addMissingVars(undefinedVars)}
                >
                  <Plus className="size-3.5" />
                  {t('ui.stacks.workbench.addMissingVars')} ({undefinedVars.length})
                </Button>
              )}
            </div>
            <fieldset className="min-h-0 flex-1" disabled={readOnly}>
              <EnvEditor draft={envDraft} onChange={onEnvChange} fill />
            </fieldset>
          </div>
        )}
      </div>
    </div>
  )
}
