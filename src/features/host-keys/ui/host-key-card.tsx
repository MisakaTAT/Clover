import { useTranslation } from 'react-i18next'
import { Copy, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import type { KnownHostEntry } from '@/types/app-bindings'
import type { SshHost } from '@/features/environments/api/use-environments'
import { Button } from '@/shared/ui/button'
import { cn } from '@/shared/lib/utils'
import type { ProbeState } from '@/features/host-keys/model/host-key'

interface HostKeyCardProps {
  entry: KnownHostEntry
  environments: SshHost[]
  state?: ProbeState
  probeDisabled?: boolean
  onProbe: () => void
  onCopy: () => void
  onTrust: (fingerprint: string) => void
  onDelete: () => void
}

function FingerprintLine({ value, tone }: { value: string; tone?: 'danger' }) {
  return (
    <code
      className={cn(
        'block font-mono text-xs leading-5 break-all select-text',
        tone === 'danger' ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {value}
    </code>
  )
}

function StatusLabel({ state }: { state?: ProbeState }) {
  const { t } = useTranslation()
  if (!state || state.status === 'probing') return null

  if (state.status === 'match') {
    return <span className="shrink-0 text-xs text-emerald-600 dark:text-emerald-400">{t('ui.hostKeys.matches')}</span>
  }
  if (state.status === 'failed') {
    return (
      <span className="shrink-0 cursor-help text-xs text-muted-foreground" title={state.message}>
        {t('ui.hostKeys.checkFailed')}
      </span>
    )
  }
  return (
    <span className="shrink-0 text-xs font-medium text-red-600 dark:text-red-400">{t('ui.hostKeys.mismatch')}</span>
  )
}

export function HostKeyCard({
  entry,
  environments,
  state,
  probeDisabled,
  onProbe,
  onCopy,
  onTrust,
  onDelete,
}: HostKeyCardProps) {
  const { t } = useTranslation()
  const mismatch = state?.status === 'mismatch'
  const probing = state?.status === 'probing'
  const names = environments.map((environment) => environment.name).join(t('ui.common.listSeparator'))

  const address = entry.host + ':' + entry.port
  return (
    <article className={cn('px-4 py-3 first:rounded-t-xl last:rounded-b-xl', mismatch && 'bg-red-500/5')}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {names && (
              <h3 className="truncate text-sm font-medium" title={names}>
                {names}
              </h3>
            )}
            <code
              className={cn('truncate select-text', names ? 'text-xs text-muted-foreground' : 'text-sm font-medium')}
              title={address}
            >
              {address}
            </code>
            <StatusLabel state={state} />
          </div>
          <FingerprintLine value={entry.fingerprint} />
        </div>
        <div className="flex shrink-0 items-center">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`${t('ui.hostKeys.recheck')} ${address}`}
            title={t('ui.hostKeys.recheck')}
            disabled={probing || probeDisabled}
            onClick={onProbe}
            className={cn(
              'transition-colors disabled:opacity-100',
              probeDisabled && !probing ? 'text-muted-foreground/40' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <RefreshCw aria-hidden className={cn('size-3.5', probing && 'animate-spin')} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`${t('ui.hostKeys.copyFingerprint')} ${address}`}
            title={t('ui.hostKeys.copyFingerprint')}
            onClick={onCopy}
            className="text-muted-foreground hover:text-foreground"
          >
            <Copy aria-hidden className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`${t('ui.common.delete')} ${address}`}
            title={t('ui.common.delete')}
            onClick={onDelete}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 aria-hidden className="size-3.5" />
          </Button>
        </div>
      </div>

      {mismatch ? (
        <div className="mt-2 flex items-center gap-2 border-t border-red-500/20 pt-2">
          <div className="min-w-0 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t('ui.hostKeys.currentFingerprint')}</span>
            <FingerprintLine value={state.fingerprint} tone="danger" />
          </div>
          <Button type="button" variant="outline" size="xs" onClick={() => onTrust(state.fingerprint)}>
            <ShieldCheck />
            {t('ui.hostKeys.trustInstead')}
          </Button>
        </div>
      ) : null}
    </article>
  )
}
