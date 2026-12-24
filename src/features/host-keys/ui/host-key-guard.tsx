import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { ShieldAlert, ShieldQuestion } from 'lucide-react'
import { events, commands, type HostKeyPrompt } from '@/types/app-bindings'
import { ConfirmDialog } from '@/shared/components/confirm-dialog'
import { toast } from '@/shared/components/toast'
import { hostKeyId } from '@/features/host-keys/model/host-key'
import { qk } from '@/shared/api/query-keys'
import { getErrorCode, toastAppError } from '@/shared/lib/errors'

function Fingerprint({ label, value, tone }: { label: string; value: string; tone?: 'danger' }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <code
        className={`block rounded bg-muted px-2 py-1 font-mono text-[12px] break-all ${
          tone === 'danger' ? 'text-red-700 dark:text-red-400' : 'text-foreground'
        }`}
      >
        {value}
      </code>
    </div>
  )
}

/** 主机密钥首次出现或发生变化时展示指纹，由用户决定是否信任 */
export function HostKeyGuard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [prompts, setPrompts] = useState<HostKeyPrompt[]>([])
  const prompt = prompts[0]

  const trusting = useRef<HostKeyPrompt | null>(null)

  useEffect(() => {
    let closed = false
    let stop: (() => void) | undefined
    let buffered: HostKeyPrompt[] | undefined = []
    function enqueue(next: HostKeyPrompt) {
      if (closed) return
      const id = hostKeyId(next.host, next.port)
      setPrompts((queue) => {
        const existing = queue.find((item) => hostKeyId(item.host, item.port) === id)
        if (!existing) return [...queue, next]
        if (existing.fingerprint === next.fingerprint) return queue
        return queue.map((item) => (item === existing ? next : item))
      })
    }
    // Listen before reading the queue so prompts arriving during the snapshot aren't lost.
    async function start() {
      const off = await events.hostKeyPromptRequired
        .listen(({ payload }) => {
          if (buffered) buffered.push(payload.prompt)
          else enqueue(payload.prompt)
        })
        .catch((error) => {
          toastAppError(error)
          return undefined
        })
      if (closed) return off?.()
      stop = off
      try {
        const pending = await commands.listPendingHostKeys()
        pending.forEach(enqueue)
      } finally {
        buffered?.forEach(enqueue)
        buffered = undefined
      }
    }
    void start().catch((error) => toastAppError(error))
    return () => {
      closed = true
      stop?.()
    }
  }, [])

  async function handleTrust() {
    if (!prompt || trusting.current === prompt) return
    trusting.current = prompt
    try {
      await commands.trustHostKey(prompt.host, prompt.port, prompt.fingerprint)
      toast.success(t('ui.hostKeyGuard.trusted'), { description: `${prompt.host}:${prompt.port}` })
      await queryClient.invalidateQueries({
        predicate: ({ queryKey, state }) =>
          queryKey[0] === qk.knownHosts()[0] ||
          (state.status === 'error' &&
            ((queryKey[0] === 'environment' && queryKey[2] === 'access') ||
              getErrorCode(state.error).startsWith('ssh.host_key'))),
      })
    } catch (error) {
      toastAppError(error, t('ui.hostKeyGuard.trustFailed'))
    }
  }

  if (!prompt) return null

  const changed = Boolean(prompt.known_fingerprint)
  const Icon = changed ? ShieldAlert : ShieldQuestion

  return (
    <ConfirmDialog
      key={JSON.stringify([prompt.host, prompt.port, prompt.fingerprint])}
      open
      onOpenChange={(open) => {
        if (open) return
        if (trusting.current !== prompt) {
          void commands
            .dismissHostKey(prompt.host, prompt.port, prompt.fingerprint)
            .catch((error) => toastAppError(error))
        }
        setPrompts((queue) => queue.filter((item) => item !== prompt))
      }}
      title={
        <span className="inline-flex items-center gap-2">
          <Icon className={`size-4 ${changed ? 'text-red-600 dark:text-red-400' : 'text-amber-600'}`} />
          {changed ? t('ui.hostKeyGuard.changedTitle') : t('ui.hostKeyGuard.firstTitle')}
        </span>
      }
      description={t(changed ? 'ui.hostKeyGuard.changedBody' : 'ui.hostKeyGuard.firstBody', {
        host: prompt.host,
        port: String(prompt.port),
      })}
      extra={
        <div className="space-y-3">
          {prompt.known_fingerprint ? (
            <Fingerprint label={t('ui.hostKeyGuard.knownLabel')} value={prompt.known_fingerprint} />
          ) : null}
          <Fingerprint
            label={t('ui.hostKeyGuard.currentLabel')}
            value={prompt.fingerprint}
            tone={changed ? 'danger' : undefined}
          />
        </div>
      }
      confirmText={changed ? t('ui.hostKeyGuard.trustNew') : t('ui.hostKeyGuard.trustContinue')}
      cancelText={t('ui.hostKeyGuard.cancelConnect')}
      destructive={changed}
      onConfirm={handleTrust}
    />
  )
}
