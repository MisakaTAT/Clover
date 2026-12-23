import { LoadingState, FilterSelect } from '@/shared/components'
import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, RefreshCw } from 'lucide-react'
import { useStackLogs } from '@/features/stacks/api/use-stacks'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { saveTextFile } from '@/shared/lib/file-dialogs'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Switch } from '@/shared/ui/switch'
import type { StackDetail } from '@/types/app-bindings'

function highlight(text: string, term: string) {
  if (!term) return text
  const pattern = new RegExp('(' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi')
  return text.split(pattern).map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part))
}

export function StackLogs({ detail }: { detail: StackDetail }) {
  const { t } = useTranslation()
  const { summary, services } = detail
  const [service, setService] = useState('')
  const [tail, setTail] = useState(100)
  const [timestamps, setTimestamps] = useState(false)
  const [term, setTerm] = useState('')
  const selected = services.includes(service) ? service : ''
  const logs = useStackLogs(summary.environment_id, summary.id, tail, timestamps, selected || null)
  const output = useMemo(() => highlight(logs.data ?? '', term), [logs.data, term])
  return (
    <div className="flex h-full min-h-72 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect
          className="max-w-56"
          label={t('ui.stacks.allServices')}
          value={selected}
          onValueChange={setService}
          options={[
            { value: '', label: t('ui.stacks.allServices') },
            ...services.map((name) => ({ value: name, label: name })),
          ]}
        />
        <FilterSelect
          label={t('ui.workbench.tail')}
          value={String(tail)}
          onValueChange={(v) => setTail(Number(v))}
          options={[50, 100, 200, 500, 1000].map((n) => ({ value: String(n), label: t('ui.logs.tail', { count: n }) }))}
        />
        <label className="flex items-center gap-2 text-xs">
          <Switch size="sm" checked={timestamps} onCheckedChange={setTimestamps} />
          {t('ui.logs.timestamps')}
        </label>
        <Input
          type="search"
          className="h-7 min-w-32 flex-1"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={t('ui.common.search')}
          aria-label={t('ui.common.search')}
        />
        <Button
          variant="outline"
          size="icon-sm"
          disabled={logs.isFetching}
          aria-label={t('ui.common.refresh')}
          title={t('ui.common.refresh')}
          onClick={() => void logs.refetch()}
        >
          <RefreshCw />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!logs.data}
          onClick={() =>
            void saveTextFile(summary.name + '.log', logs.data ?? '').catch((error) => toastAppError(error))
          }
        >
          <Download />
          {t('ui.common.export')}
        </Button>
      </div>
      {logs.error && (
        <p role="alert" className="text-destructive">
          {getErrorMessage(logs.error)}
        </p>
      )}
      <pre className="flex-1 overflow-auto rounded-lg bg-zinc-950 p-4 text-xs leading-relaxed break-all whitespace-pre-wrap text-zinc-100">
        {logs.isPending ? <LoadingState className="text-zinc-400" /> : logs.data ? output : t('ui.stacks.noLogs')}
      </pre>
    </div>
  )
}
