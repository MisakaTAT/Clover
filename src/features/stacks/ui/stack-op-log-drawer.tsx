import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Terminal, X } from 'lucide-react'
import type { OperationLog } from '@/features/stacks/api/use-stack-operation'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { ToneBadge } from '@/shared/components/tone-badge'
import { getErrorMessage } from '@/shared/lib/errors'

export function StackOpLogDrawer({
  log,
  open,
  setOpen,
}: {
  log: OperationLog | null
  open: boolean
  setOpen: (value: boolean) => void
}) {
  const { t } = useTranslation()
  const output = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (open && output.current) output.current.scrollTop = output.current.scrollHeight
  }, [log, open])
  if (!log) return null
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
        <pre
          ref={output}
          role="log"
          className="min-h-0 flex-1 overflow-auto rounded-lg bg-zinc-950 p-4 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-zinc-100"
        >
          {log.output}
        </pre>
        {log.error != null && (
          <p className="text-destructive" role="alert">
            {getErrorMessage(log.error)}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
