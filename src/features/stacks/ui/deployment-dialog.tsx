import { AutoScrollLog } from '@/shared/components/auto-scroll-log'
import { copyText } from '@/shared/lib/clipboard'
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'wouter'
import { Ban, CheckCircle2, Circle, Copy, Loader2, RotateCcw, Terminal, X, XCircle } from 'lucide-react'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { DialogAction } from '@/shared/components/dialog-action'
import { Button } from '@/shared/ui/button'
import { Badge } from '@/shared/ui/badge'
import { toneBadge } from '@/shared/styles/variants'
import { LoadingState } from '@/shared/components/loading-state'
import { formatAppError, resolveAppError } from '@/shared/lib/errors'
import { environmentPath } from '@/shared/lib/app-router'
import { useEnvironmentContext } from '@/features/environments/model/environment-context'
import { isActive, taskStateLabels } from '@/features/tasks/model/tasks'
import type { DeploymentTask } from '@/features/stacks/model/deployment'
import { composeDetail } from '@/features/stacks/model/compose-output'
import { useAdoptStack } from '@/features/stacks/api/use-stacks'
import { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { StackIcon } from '@/shared/lib/resource-icons'
function DeploymentOutput({ text, truncated }: { text: string; truncated: boolean }) {
  const { t } = useTranslation()
  const copy = () => copyText(text, t('ui.tasks.outputCopied'))

  return (
    <div className="overflow-hidden rounded-lg border bg-muted/30">
      <div className="flex items-center gap-2 border-b bg-muted/50 py-1 pr-1.5 pl-3 text-xs font-medium">
        <Terminal className="size-3.5 text-muted-foreground" />
        {t('ui.tasks.output')}
        {truncated && <span className="font-normal text-muted-foreground">{t('ui.tasks.outputTail')}</span>}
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
      <AutoScrollLog
        text={text}
        aria-label={t('ui.tasks.output')}
        tabIndex={0}
        className="h-[min(36vh,340px)] overscroll-contain px-3 py-2.5 [font-variant-ligatures:none]"
      />
    </div>
  )
}

interface Props {
  task: DeploymentTask
  close: () => void
  environment?: string
  edit?: () => void
  retry?: () => void
  select?: (id: string) => void
}
export function DeploymentDialog({ task, close, environment, edit, retry, select }: Props) {
  const { t } = useTranslation()
  const [location, navigate] = useLocation()
  const d = task.deployment
  useSyncExternalStore(d.subscribe, d.snapshot)
  const { environments } = useEnvironmentContext()
  const { start, current } = useStackOperation(d.envId)
  const adopt = useAdoptStack(d.envId)
  const active = isActive(task),
    failed = task.state === 'failed',
    success = task.state === 'completed',
    cancelled = task.state === 'cancelled'
  const error = failed ? resolveAppError(task.error) : null
  const conflict = current?.id === task.id && error?.code === 'stack.files_exist' ? error.params : null
  const step = d.step
  const text = d.output.text
  const detail = composeDetail(error?.detail)
  const install = d.kind === 'install'
  const upgrade = d.kind === 'upgrade_app'
  const status =
    active && task.state === 'cancelling'
      ? t(taskStateLabels.cancelling)
      : cancelled
        ? t(taskStateLabels.cancelled)
        : install
          ? t(success ? 'ui.appstore.installed' : failed ? 'ui.appstore.failed' : 'ui.appstore.installing')
          : upgrade
            ? t(success ? 'ui.appstore.upgraded' : failed ? 'ui.appstore.upgradeFailed' : 'ui.appstore.upgrading')
            : t(success ? 'ui.stacks.success' : failed ? 'ui.stacks.failed' : 'ui.stacks.inProgress')
  const steps: [string, string][] = []
  if (install || upgrade) {
    steps.push(
      ['prepare', t('ui.appstore.stepPrepare')],
      ['deploy', t('ui.appstore.stepDeploy')],
      ['network', t('ui.appstore.stepNetwork')]
    )
    if (upgrade) steps.push(['pull', t('ui.tasks.pullImages')])
  } else if (['up', 'create', 'pull', 'force_up', 'scale'].includes(d.kind)) {
    steps.push(['prepare', t('ui.tasks.checkConfig')])
    if (d.saving) steps.push(['save', t('ui.tasks.saveConfig')])
    if (d.kind === 'create') steps.push(['create', t('ui.tasks.createStack')])
    if (d.kind === 'pull') steps.push(['pull', t('ui.tasks.pullImages')])
  }
  if (steps.length) {
    const scaleToZero = d.retryRequest?.kind === 'scale' && d.retryRequest.replicas === 0
    steps.push(['start', t(scaleToZero ? 'ui.tasks.scaleToZero' : 'ui.appstore.stepStart')])
  }
  const index = steps.findIndex(([key]) => key === (step?.step ?? 'prepare'))
  const openStack = (id: string) => {
    close()
    navigate(environmentPath(d.envId, 'stacks', id))
  }
  const retryable =
    (failed || cancelled) &&
    d.kind !== 'down' &&
    error?.code !== 'stack.cancel_unconfirmed' &&
    error?.code !== 'stack.already_exists' &&
    current?.id === task.id
  const canRun = retryable && !upgrade && d.stackId && (!d.saving || d.saved) && select
  const again = () => {
    if (retry) {
      retry()
      return
    }
    if (!d.stackId || !select) return
    const next = start(d.name, d.retryRequest ?? { kind: 'up', stack_id: d.stackId, config: null })
    if (next) select(next.id)
  }
  const target = d.stackId && location !== environmentPath(d.envId, 'stacks', d.stackId) ? d.stackId : undefined
  const canEdit = edit && (!d.stackId || (upgrade && !success))
  const footer =
    !active && (canEdit || target || conflict) ? (
      <div className="flex justify-end gap-2">
        {canEdit && (
          <Button variant="outline" onClick={edit} disabled={adopt.isPending}>
            {t('ui.appstore.editConfig')}
          </Button>
        )}
        {target && <Button onClick={() => openStack(target)}>{t('ui.stacks.go')}</Button>}
        {conflict && (
          <Button
            disabled={adopt.isPending}
            onClick={() =>
              adopt.mutate(
                { project_name: d.name, working_dir: conflict.working_dir, compose_file: conflict.compose_file },
                { onSuccess: ({ summary }) => openStack(summary.id) }
              )
            }
          >
            {t('ui.stacks.adopt')}
          </Button>
        )}
      </div>
    ) : null
  return (
    <StandardDialog
      open
      onOpenChange={close}
      title={t(task.title)}
      icon={StackIcon}
      widthClassName="w-[min(780px,94vw)] min-w-0"
      showCloseButton={false}
      disableClose={adopt.isPending}
      footer={footer}
      headerActions={
        <div className="flex flex-row-reverse items-center gap-2">
          <DialogAction
            label={t(active ? 'ui.tasks.background' : 'ui.common.close')}
            onClick={close}
            disabled={adopt.isPending}
          >
            <X />
          </DialogAction>
          {active && (
            <DialogAction label={t('ui.tasks.cancel')} disabled={task.state === 'cancelling'} onClick={d.cancel}>
              <Ban />
            </DialogAction>
          )}
          {retryable && (retry || canRun) && (
            <DialogAction label={t('ui.common.retry')} onClick={again}>
              <RotateCcw />
            </DialogAction>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm">
          <span className="truncate font-medium" title={d.name}>
            {d.name}
            {d.retryRequest && 'service' in d.retryRequest && d.retryRequest.service && (
              <> · {d.retryRequest.service}</>
            )}
          </span>
          {d.template && <span className="text-xs text-muted-foreground">{d.template.version}</span>}
          <div className="ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
            <span className="truncate">
              {environment ?? environments.find((e) => e.id === d.envId)?.name ?? d.envId}
            </span>
            {active &&
              step?.message_code === 'install.data_copy_progress' &&
              t('backend.install.data_copy_progress', {
                transferred: step.params.transferred,
                total: step.params.total,
                percent: step.params.percent,
              })}

            <Badge
              role="status"
              className={toneBadge({ tone: success ? 'success' : failed ? 'danger' : cancelled ? 'muted' : 'info' })}
            >
              {status}
            </Badge>
          </div>
        </div>
        {step?.step === 'waiting'
          ? active && <div className="text-sm text-muted-foreground">{t('ui.tasks.waitingDeployment')}</div>
          : steps.length > 0 && (
              <ol className="flex items-center text-xs">
                {steps.map(([key, label], i) => {
                  const done = success || i < index || (i === index && step?.status === 'done'),
                    current = !done && i === index
                  const Icon = done ? CheckCircle2 : !current ? Circle : failed ? XCircle : cancelled ? Ban : Loader2
                  return (
                    <li
                      key={key}
                      aria-current={current ? 'step' : undefined}
                      className="flex items-center gap-1.5 not-last:flex-1"
                    >
                      <Icon
                        className={
                          'size-4 shrink-0 ' +
                          (done
                            ? 'text-emerald-500'
                            : !current || cancelled
                              ? 'text-muted-foreground'
                              : failed
                                ? 'text-destructive'
                                : 'animate-spin text-primary')
                        }
                      />
                      <span>{label}</span>
                      {i + 1 < steps.length && <span className="mx-2 h-px flex-1 bg-border" />}
                    </li>
                  )
                })}
              </ol>
            )}
        {text.trim() ? (
          <DeploymentOutput text={text} truncated={d.output.truncated} />
        ) : active ? (
          <LoadingState className="h-[calc(min(36vh,340px)+35px)]" />
        ) : null}
        {error && (
          <div
            role="alert"
            className="max-h-32 overflow-auto rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm wrap-anywhere whitespace-pre-wrap text-destructive select-text"
          >
            {formatAppError(error, text.includes(detail) ? null : detail)}
            {conflict && <p>{t('ui.stacks.adoptHint')}</p>}
          </div>
        )}
      </div>
    </StandardDialog>
  )
}
