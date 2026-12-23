import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw, Terminal, X } from 'lucide-react'
import type { useStackOperation } from '@/features/stacks/api/use-stack-operation'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { ToneBadge } from '@/shared/components/tone-badge'
import { LoadingState } from '@/shared/components/loading-state'
import { resolveAppError } from '@/shared/lib/errors'
import { composeDetail } from '@/features/stacks/model/compose-output'

export function StackOpLogDrawer({ log, open, setOpen, retry, stream }: ReturnType<typeof useStackOperation>) {
  const { t } = useTranslation()
  const output = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  const text = useSyncExternalStore(stream.subscribe, () => (open ? stream.getOutput() : ''))
  const running = log?.status === 'inProgress'
  useEffect(() => {
    if (running || !open) follow.current = true
  }, [open, running])
  useEffect(() => {
    if (follow.current && output.current) output.current.scrollTop = output.current.scrollHeight
  }, [text, open])
  const error = log?.error != null ? resolveAppError(log.error) : null
  if (!log) return null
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
          <DialogTitle className="truncate">
            {t('ui.stacks.operation')} · {log.stack.name} /{' '}
            {t(log.action === 'restart' ? 'ui.containers.restart' : `ui.stacks.${log.action}`)}
          </DialogTitle>
          <ToneBadge
            dot
            pulse={log.status === 'inProgress'}
            tone={log.status === 'failed' ? 'danger' : log.status === 'success' ? 'success' : 'pending'}
          >
            {t(`ui.stacks.${log.status}`)}
          </ToneBadge>
          {log.status === 'failed' && retry && (
            <Button size="sm" variant="outline" onClick={retry}>
              <RotateCcw />
              {t('ui.common.retry')}
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            className="ml-auto"
            aria-label={t('ui.common.close')}
            onClick={() => setOpen(false)}
          >
            <X />
          </Button>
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
        ) : log.status === 'inProgress' ? (
          <LoadingState />
        ) : (
          <div className="grid flex-1 place-items-center text-sm text-muted-foreground">{t('ui.stacks.noOutput')}</div>
        )}
      </DialogContent>
    </Dialog>
  )
}
