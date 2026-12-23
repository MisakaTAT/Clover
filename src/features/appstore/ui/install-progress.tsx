import { useLayoutEffect, useRef } from 'react'
import { CheckCircle2, Circle, Copy, Layers3, Loader2, Terminal, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/shared/components/toast'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { cn } from '@/shared/lib/utils'
import { toneBadge } from '@/shared/styles/variants'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import type { AppError, InstallStepEvent } from '@/types/app-bindings'

const steps = [
  ['prepare', 'ui.appstore.stepPrepare'],
  ['deploy', 'ui.appstore.stepDeploy'],
  ['network', 'ui.appstore.stepNetwork'],
  ['start', 'ui.appstore.stepStart'],
] as const

const stepStyles = {
  done: { icon: CheckCircle2, color: 'text-emerald-500' },
  waiting: { icon: Circle, color: 'text-muted-foreground/40' },
  failed: { icon: XCircle, color: 'text-destructive' },
  running: { icon: Loader2, color: 'animate-spin text-primary' },
}

// Strip terminal controls after joining chunks, which can split an escape sequence.
const ansiControl = new RegExp(String.fromCharCode(27) + String.raw`\[[0-9;?]*[ -/]*[@-~]`, 'g')

function cleanOutput(text: string) {
  return text.replace(ansiControl, '').replace(/\r\n?/g, '\n').trimEnd()
}

function InstallOutput({ text, truncated }: { text: string; truncated: boolean }) {
  const { t } = useTranslation()
  const viewport = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    const el = viewport.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [text])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('ui.appstore.outputCopied'))
    } catch (error) {
      toastAppError(error)
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border bg-muted/30">
      <div className="flex items-center gap-2 border-b bg-muted/50 py-1 pr-1.5 pl-3 text-xs font-medium">
        <Terminal className="size-3.5 text-muted-foreground" />
        {t('ui.appstore.output')}
        {truncated && <span className="font-normal text-muted-foreground">{t('ui.appstore.outputTail')}</span>}
        <Button
          variant="ghost"
          size="icon-xs"
          className="ml-auto text-muted-foreground"
          aria-label={t('ui.common.copy')}
          title={t('ui.common.copy')}
          onClick={copy}
        >
          <Copy />
        </Button>
      </div>
      <pre
        ref={viewport}
        aria-label={t('ui.appstore.output')}
        tabIndex={0}
        className="max-h-52 overflow-auto overscroll-contain px-3 py-2.5 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap select-text"
        onScroll={({ currentTarget: el }) => {
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8
        }}
      >
        {text}
      </pre>
    </div>
  )
}

interface InstallProgressProps {
  name: string
  version: string
  step: InstallStepEvent | null
  output: { text: string; truncated: boolean }
  error: AppError | null
  success: boolean
}

export function InstallProgress({ name, version, step, output, error, success }: InstallProgressProps) {
  const { t } = useTranslation()
  const currentStep = step?.step ?? (error?.params.stack_id || output.text ? 'start' : 'prepare')
  const index = steps.findIndex(([key]) => key === currentStep)
  const failed = !!error || step?.status === 'error'
  const upload = !success && !error && step?.step === 'deploy' && step.status === 'running' ? step : null
  const status = success ? t('ui.appstore.installed') : failed ? t('ui.appstore.failed') : t('ui.appstore.installing')
  const message = error ? getErrorMessage(error) : ''
  const detail = cleanOutput(error?.detail ?? '').trim()
  const text = cleanOutput(output.text)
  const showDetail =
    detail && detail !== message && !text.includes(detail) && !(output.truncated && detail.endsWith(text))

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <Layers3 className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium" title={name}>
          {name}
        </span>
        <span className="truncate text-xs text-muted-foreground">{version}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {upload?.message_code === 'install.data_copy_progress' &&
            t('backend.install.data_copy_progress', {
              transferred: upload.params.transferred,
              total: upload.params.total,
              percent: upload.params.percent,
            })}
          {upload?.message_code === 'install.data_copy_progress_unknown' &&
            t('backend.install.data_copy_progress_unknown', { transferred: upload.params.transferred })}
          <Badge role="status" className={toneBadge({ tone: success ? 'success' : failed ? 'danger' : 'info' })}>
            {status}
          </Badge>
        </div>
      </div>
      <ol className="flex items-center text-xs">
        {steps.map(([key, label], i) => {
          const done = success || i < index || (i === index && step?.status === 'done')
          const current = !done && i === index
          const state = done ? 'done' : !current ? 'waiting' : failed ? 'failed' : 'running'
          const { icon: Icon, color } = stepStyles[state]
          return (
            <li
              key={key}
              aria-current={current ? 'step' : undefined}
              className="flex items-center gap-1.5 not-last:flex-1"
            >
              <Icon className={cn('size-4 shrink-0 transition-colors', color)} />
              <span className={cn(!current && 'text-muted-foreground', current && failed && 'text-destructive')}>
                {t(label)}
              </span>
              {i < steps.length - 1 && (
                <span className={cn('mx-2 h-px flex-1 bg-border transition-colors', done && 'bg-emerald-500/40')} />
              )}
            </li>
          )
        })}
      </ol>
      {error && (
        <div
          role="alert"
          className="space-y-1 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm wrap-anywhere text-destructive select-text"
        >
          <p>{message}</p>
          {error.code === 'stack.files_exist' && <p className="text-xs">{t('ui.stacks.adoptHint')}</p>}
          {showDetail && <pre className="max-h-32 overflow-auto font-mono text-xs whitespace-pre-wrap">{detail}</pre>}
        </div>
      )}
      {text && <InstallOutput text={text} truncated={output.truncated} />}
    </div>
  )
}
