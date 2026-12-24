import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw, Terminal, X } from 'lucide-react'
import type { useStackOperation, OperationLog } from '@/features/stacks/api/use-stack-operation'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { DialogAction } from '@/shared/components/dialog-action'
import { ToneBadge } from '@/shared/components/tone-badge'
import { LoadingState } from '@/shared/components/loading-state'
import { resolveAppError } from '@/shared/lib/errors'
import { composeDetail } from '@/features/stacks/model/compose-output'

export function StackOpLogDrawer({ log, open, setOpen, retry, stream }: ReturnType<typeof useStackOperation>) {
  const { t } = useTranslation()
  const text = useSyncExternalStore(stream.subscribe, () => (open ? stream.getOutput() : ''))
  if (!log) return null
  return (
    <StackLogDrawer
      open={open}
      setOpen={setOpen}
      retry={retry}
      name={log.stack.name}
      action={t(log.action === 'restart' ? 'ui.containers.restart' : `ui.stacks.${log.action}`)}
      text={text}
      status={log.status}
      error={log.error}
    />
  )
}

interface LogProps {
  open: boolean
  setOpen: (open: boolean) => void
  retry?: () => void
  name: string
  environment?: string
  action: string
  text: string
  status: OperationLog['status']
  error?: unknown
}
export function StackLogDrawer({
  open,
  setOpen,
  retry,
  name,
  environment,
  action,
  text,
  status,
  error: failure,
}: LogProps) {
  const { t } = useTranslation()
  const output = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  const running = status === 'inProgress'
  useEffect(() => {
    if (running || !open) follow.current = true
  }, [open, running])
  useEffect(() => {
    if (follow.current && output.current) output.current.scrollTop = output.current.scrollHeight
  }, [text, open])
  const error = failure != null ? resolveAppError(failure) : null
  const detail = composeDetail(error?.detail)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        zoom={false}
        className="top-auto bottom-0 flex h-[50vh] max-w-none translate-y-0 flex-col rounded-b-none sm:max-w-none data-open:slide-in-from-bottom-6 data-closed:slide-out-to-bottom-6"
      >
        <header className="flex items-center gap-2">
          <Terminal className="size-4" />
          <DialogTitle className="flex min-w-0 items-baseline gap-2">
            <span className="truncate" title={name}>
              {name}
            </span>
            <span className="shrink-0 text-sm font-normal text-muted-foreground">{action}</span>
          </DialogTitle>
          {environment && (
            <span className="truncate text-xs text-muted-foreground" title={environment}>
              {environment}
            </span>
          )}
          <ToneBadge
            dot
            pulse={status === 'inProgress'}
            tone={status === 'failed' ? 'danger' : status === 'success' ? 'success' : 'pending'}
          >
            {t(`ui.stacks.${status}`)}
          </ToneBadge>
          <div className="ml-auto flex items-center gap-2">
            {status === 'failed' && retry && (
              <DialogAction label={t('ui.common.retry')} onClick={retry}>
                <RotateCcw />
              </DialogAction>
            )}
            <DialogAction label={t('ui.common.close')} onClick={() => setOpen(false)}>
              <X />
            </DialogAction>
          </div>
        </header>
        {text || error ? (
          <pre
            ref={output}
            role="log"
            onScroll={(event) => {
              const el = event.currentTarget
              follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24
            }}
            className="min-h-0 flex-1 overflow-auto rounded-lg bg-zinc-950 p-4 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-zinc-100 [font-variant-ligatures:none]"
          >
            {text}
            {error && (
              <span role="alert" className="block text-red-300">
                {error.message}
                {detail && detail !== error.message && !text.includes(detail) && (
                  <span className="block">{detail}</span>
                )}
              </span>
            )}
          </pre>
        ) : status === 'inProgress' ? (
          <LoadingState />
        ) : (
          <div className="grid flex-1 place-items-center text-sm text-muted-foreground">{t('ui.stacks.noOutput')}</div>
        )}
      </DialogContent>
    </Dialog>
  )
}
