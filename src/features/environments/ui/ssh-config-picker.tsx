import { useTranslation } from 'react-i18next'
import { KeyRound, Route } from 'lucide-react'
import { useSshConfigHosts } from '@/features/environments/api/use-environments'
import { LoadingState } from '@/shared/components/loading-state'
import { QueryErrorAlert } from '@/shared/components/query-error-alert'
import { Button } from '@/shared/ui/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from '@/shared/ui/combobox'
import type { SshConfigHost } from '@/types/app-bindings'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (host: SshConfigHost) => void
}

export function SshConfigPicker({ open, onOpenChange, onSelect }: Props) {
  const { t } = useTranslation()
  const { data: hosts, error, isPending, refetch } = useSshConfigHosts(open)
  return (
    <Combobox<SshConfigHost>
      open={open}
      onOpenChange={onOpenChange}
      items={hosts ?? []}
      value={null}
      onValueChange={(host) => {
        if (host) onSelect(host)
      }}
      autoHighlight
      itemToStringLabel={(host) => host.alias}
      itemToStringValue={(host) => host.alias}
      filter={(host, query) => Object.values(host).join(' ').toLowerCase().includes(query.trim().toLowerCase())}
    >
      <ComboboxTrigger
        render={<Button type="button" variant="ghost" size="sm" />}
        className="-my-1 -mr-2 text-xs text-muted-foreground"
        title={t('ui.env.import')}
      >
        {t('ui.environmentDialog.importSsh')}
      </ComboboxTrigger>
      <ComboboxContent align="end" className="w-[min(22rem,90vw)] min-w-0">
        <ComboboxInput
          showTrigger={false}
          aria-label={t('ui.env.searchConfig')}
          placeholder={t('ui.env.searchConfig')}
        />
        {isPending ? (
          <LoadingState compact className="min-h-16" />
        ) : error ? (
          <QueryErrorAlert compact error={error} onRetry={refetch} />
        ) : (
          <ComboboxEmpty>{hosts.length ? t('ui.common.noMatch') : t('ui.env.noHosts')}</ComboboxEmpty>
        )}
        <ComboboxList aria-label={t('ui.env.import')}>
          {(host: SshConfigHost) => (
            <ComboboxItem
              key={host.alias}
              value={host}
              className="flex-col items-stretch gap-1 px-2.5 py-2 text-compact"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate font-medium" title={host.alias}>
                  {host.alias}
                </span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {host.user && host.user + '@'}
                  {host.hostname || host.alias}:{host.port ?? 22}
                </span>
              </div>
              {(host.identity_file || host.proxy_jump) && (
                <div className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                  {host.identity_file && (
                    <>
                      <KeyRound className="size-3" aria-label={t('ui.environmentDialog.keyPath')} />
                      <span className="truncate" title={host.identity_file}>
                        {host.identity_file}
                      </span>
                    </>
                  )}
                  {host.proxy_jump && (
                    <>
                      <Route className="size-3" aria-label={t('ui.env.proxy')} />
                      <span className="truncate" title={host.proxy_jump}>
                        {host.proxy_jump}
                      </span>
                    </>
                  )}
                </div>
              )}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
