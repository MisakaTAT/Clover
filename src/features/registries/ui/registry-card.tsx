import { useTranslation } from 'react-i18next'
import { Copy, Loader2, Pencil, Star, Trash2, UserRound, Zap } from 'lucide-react'
import { RegistryIcon } from '@/shared/lib/resource-icons'
import { siDocker, siGithub, siGitlab } from 'simple-icons'
import { toast } from '@/shared/components'
import { toastAppError } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import type { RegistrySummary } from '@/types/app-bindings'

const providers = new Map([
  ['docker.io', siDocker],
  ['index.docker.io', siDocker],
  ['registry-1.docker.io', siDocker],
  ['ghcr.io', siGithub],
  ['registry.gitlab.com', siGitlab],
])

function RegistryLogo({ address }: { address: string }) {
  const host = address
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split(/[/:]/, 1)[0]
  const provider = providers.get(host)
  return (
    <div aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted">
      {provider ? (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className="size-6"
          style={{ color: provider === siGithub ? undefined : '#' + provider.hex }}
        >
          <path d={provider.path} />
        </svg>
      ) : (
        <RegistryIcon className="size-5 text-muted-foreground" />
      )}
    </div>
  )
}

interface RegistryCardProps {
  row: RegistrySummary
  busy: boolean
  testing: boolean
  onDefault: () => void
  onTest: () => void
  onEdit: () => void
  onRemove: () => void
}

export function RegistryCard({ row, busy, testing, onDefault, onTest, onEdit, onRemove }: RegistryCardProps) {
  const { t } = useTranslation()
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(row.server_address)
      toast.success(t('ui.registries.copied'))
    } catch (error) {
      toastAppError(error)
    }
  }

  return (
    <li aria-label={row.name} className="min-w-0 rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 p-4">
        <RegistryLogo address={row.server_address} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold" title={row.name}>
            {row.name}
          </h2>
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <code className="truncate select-text" title={row.server_address}>
              {row.server_address}
            </code>
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('ui.common.copy')}
              aria-label={t('ui.common.copy')}
              onClick={copyAddress}
            >
              <Copy />
            </Button>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-mt-1 -mr-1 self-start text-muted-foreground hover:text-yellow-500 aria-pressed:text-yellow-500 aria-pressed:disabled:opacity-100"
          aria-label={t('ui.registries.makeDefault')}
          aria-pressed={row.is_default}
          title={t(row.is_default ? 'ui.common.default' : 'ui.registries.makeDefault')}
          disabled={busy}
          onClick={() => {
            if (!row.is_default) onDefault()
          }}
        >
          <Star className="group-aria-pressed/button:fill-current motion-safe:transition-[fill]" />
        </Button>
      </div>
      <div className="flex items-center gap-1 border-t border-border/70 py-2 pr-3 pl-4">
        <div className="mr-auto flex min-w-0 items-center gap-1.5 pr-2 text-xs text-muted-foreground">
          <UserRound className="size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">{t('ui.registries.user')}</span>
          <span className="truncate select-text" title={row.username}>
            {row.username || '—'}
          </span>
        </div>
        <div
          role="group"
          aria-label={t('ui.common.actions')}
          className="flex shrink-0 items-center gap-1 text-muted-foreground"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('ui.registries.test')}
            aria-label={t('ui.registries.test')}
            disabled={busy}
            onClick={onTest}
          >
            {testing ? <Loader2 className="size-3.5 animate-spin" /> : <Zap className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('ui.common.edit')}
            aria-label={t('ui.common.edit')}
            disabled={busy}
            onClick={onEdit}
          >
            <Pencil className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="hover:bg-destructive/10 hover:text-destructive"
            title={t('ui.common.delete')}
            aria-label={t('ui.common.delete')}
            disabled={busy}
            onClick={onRemove}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
    </li>
  )
}
