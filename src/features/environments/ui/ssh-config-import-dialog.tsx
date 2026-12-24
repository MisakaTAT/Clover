import { LoadingState } from '@/shared/components/loading-state'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, FileInput } from 'lucide-react'
import type { SshConfigHost } from '@/types/app-bindings'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { SearchInput } from '@/shared/components/search-input'
import { Button } from '@/shared/ui/button'
import { getErrorMessage } from '@/shared/lib/errors'
import { useSshConfigHosts } from '@/features/environments/api/use-environments'

interface Props {
  onSelect: (host: SshConfigHost) => void
  onClose: () => void
}

export function SshConfigImportDialog({ onSelect, onClose }: Props) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const { data, error, isPending, refetch } = useSshConfigHosts()
  const hosts = data?.filter((host) =>
    Object.values(host).join(' ').toLowerCase().includes(search.trim().toLowerCase())
  )
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('ui.env.import')}
      icon={FileInput}
      widthClassName="w-[min(560px,94vw)] min-w-0"
    >
      <SearchInput autoFocus value={search} onChange={setSearch} placeholder={t('ui.env.searchConfig')} />
      <div className="mt-3 space-y-1 text-sm">
        {isPending ? (
          <LoadingState className="min-h-32" />
        ) : error ? (
          <div role="alert">
            {getErrorMessage(error)} <Button onClick={() => void refetch()}>{t('ui.common.retry')}</Button>
          </div>
        ) : !hosts?.length ? (
          <p className="p-6 text-center text-muted-foreground">
            {data?.length ? t('ui.common.noMatch') : t('ui.env.noHosts')}
          </p>
        ) : (
          hosts.map((host) => (
            <button
              type="button"
              key={host.alias}
              className="flex w-full items-center gap-2 rounded-lg border p-3 text-left hover:bg-muted"
              onClick={() => onSelect(host)}
            >
              <div className="min-w-0 flex-1 space-y-1 break-all">
                <p className="font-semibold">{host.alias}</p>
                <p className="font-mono text-xs">
                  {host.user && host.user + '@'}
                  {host.hostname || host.alias}:{host.port ?? 22}
                </p>
                {(host.identity_file || host.proxy_jump) && (
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {host.identity_file && (
                      <>
                        <dt>{t('ui.environmentDialog.keyPath')}</dt>
                        <dd className="font-mono">{host.identity_file}</dd>
                      </>
                    )}
                    {host.proxy_jump && (
                      <>
                        <dt>{t('ui.env.proxy')}</dt>
                        <dd className="font-mono">{host.proxy_jump}</dd>
                      </>
                    )}
                  </dl>
                )}
              </div>
              <ChevronRight className="size-4 text-muted-foreground" />
            </button>
          ))
        )}
      </div>
    </StandardDialog>
  )
}
