import { useDeferredValue, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, CheckCircle2, Copy, FileCode2, Plus, ShieldCheck, Variable } from 'lucide-react'
import { validateComposeYaml } from '@/features/stacks/model/compose-yaml'
import { resolveEnv, type EnvDraft } from '@/features/stacks/model/env-vars'
import { useValidateStackConfig } from '@/features/stacks/api/use-stacks'
import { ComposeEditor, EnvEditor } from '@/features/stacks/ui/stack-editors'
import { useCopyState } from '@/shared/lib/clipboard'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import type { StackConfigValidation } from '@/types/app-bindings'

function splitPath(filePath: string) {
  const slash = filePath.lastIndexOf('/')
  if (slash < 0) return { dir: '', name: filePath }
  return { dir: filePath.slice(0, slash), name: filePath.slice(slash) }
}

export function ComposeWorkbench({
  envId,
  stackId,
  filePath,
  yaml,
  onYamlChange,
  envDraft,
  onEnvChange,
  yamlError,
  readOnly = false,
  canValidateCli = true,
  className,
}: {
  envId: string
  stackId?: string
  filePath?: string
  yaml: string
  onYamlChange: (next: string) => void
  envDraft: EnvDraft
  onEnvChange: (next: EnvDraft) => void
  yamlError?: unknown
  readOnly?: boolean
  canValidateCli?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const [envOpen, setEnvOpen] = useState(true)
  const [cliValidation, setCliValidation] = useState<StackConfigValidation | null>(null)
  const validateCli = useValidateStackConfig(envId)
  const { copied, copy } = useCopyState()

  const deferredYaml = useDeferredValue(yaml)
  const parsed = useMemo(() => validateComposeYaml(deferredYaml), [deferredYaml])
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
  const envCount = envResult.vars?.length ?? envDraft.vars.length
  const displayPath = filePath?.trim() || ''
  const { dir, name } = splitPath(displayPath || 'compose.yaml')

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

  return (
    <div
      className={cn(
        '@container grid min-h-0 flex-1 auto-rows-[minmax(14rem,1fr)] gap-3 overflow-y-auto',
        envOpen ? 'grid-cols-1 @4xl:grid-cols-[minmax(0,3fr)_minmax(20rem,2fr)]' : 'grid-cols-1',
        className
      )}
    >
      {/* Left card: Compose YAML */}
      <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-surface-subtle/40 px-4">
          <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span
            className="flex min-w-0 flex-1 font-mono text-xs text-muted-foreground select-text"
            title={displayPath || undefined}
          >
            {dir && <span className="truncate">{dir}</span>}
            <span className="shrink-0 text-foreground">{name}</span>
          </span>
          {displayPath && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('ui.common.copy')}
              title={t('ui.common.copy')}
              className="size-6 shrink-0 text-muted-foreground/75 hover:text-foreground"
              onClick={() => void copy(displayPath)}
            >
              {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
            </Button>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className={cn(
                      'gap-1 text-xs',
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
                  <AlertTriangle className="size-3" />
                ) : (
                  <CheckCircle2 className="size-3 text-success" />
                )}
                <span>
                  {localIssueCount > 0
                    ? t('ui.stacks.workbench.issuesCount', { count: localIssueCount })
                    : t('ui.stacks.workbench.configValid')}
                </span>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 space-y-2.5 text-xs">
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
                      {undefinedVars.map((varName) => (
                        <span key={varName} className="rounded bg-muted px-1.5 py-0.5">
                          {varName}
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
              size="xs"
              variant={envOpen ? 'secondary' : 'outline'}
              aria-pressed={envOpen}
              onClick={() => setEnvOpen((v) => !v)}
            >
              <Variable className="size-3" />
              <span>{t('ui.stacks.env')}</span>
              <span className="text-muted-foreground tabular-nums">({envCount})</span>
              {undefinedVars.length > 0 && <span className="size-1.5 rounded-full bg-warning" />}
            </Button>
          </div>
        </div>
        <ComposeEditor
          borderless
          value={yaml}
          error={yamlError}
          readOnly={readOnly}
          onChange={(next) => {
            setCliValidation(null)
            onYamlChange(next)
          }}
        />
      </section>

      {/* Right card: .env */}
      {envOpen && (
        <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border bg-card">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-surface-subtle/40 px-4">
            <Variable className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="text-xs font-medium">{t('ui.stacks.env')}</span>
            <span className="text-xs text-muted-foreground tabular-nums">({envCount})</span>
            {undefinedVars.length > 0 && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="ml-auto"
                disabled={readOnly}
                onClick={() => addMissingVars(undefinedVars)}
              >
                <Plus className="size-3" />
                {t('ui.stacks.workbench.addMissingVars')} ({undefinedVars.length})
              </Button>
            )}
          </div>
          <fieldset className="min-h-0 flex-1 overflow-hidden p-4" disabled={readOnly}>
            <EnvEditor draft={envDraft} onChange={onEnvChange} fill />
          </fieldset>
        </section>
      )}
    </div>
  )
}
