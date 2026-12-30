import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FilterSelect } from '@/shared/components'
import { LogViewer } from '@/shared/components/log-viewer'
import { defaultLogOptions } from '@/shared/lib/log-view'
import { useContainerLogs } from '@/features/containers/api/use-container-logs'
import { filterLogs, type StreamFilter } from '@/features/containers/lib/log-view'

export function ContainerLogsView({
  envId,
  containerId,
  containerName,
  active,
}: {
  envId: string
  containerId: string
  containerName: string
  active: boolean
}) {
  const { t } = useTranslation()
  const [options, setOptions] = useState(defaultLogOptions)
  const [stream, setStream] = useState<StreamFilter>('all')
  const [seconds, setSeconds] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const { lines, status, truncated, clear } = useContainerLogs({
    envId,
    containerId,
    ...options,
    stream,
    seconds,
    refresh,
    enabled: active,
  })
  const visible = useMemo(() => filterLogs(lines, stream), [lines, stream])
  return (
    <LogViewer
      active={active}
      name={containerName}
      lines={visible}
      status={status}
      options={options}
      onOptionsChange={setOptions}
      onClear={clear}
      onRefresh={() => setRefresh((n) => n + 1)}
      filters={
        <>
          {truncated && <span className="text-xs text-muted-foreground">{t('ui.tasks.outputTail')}</span>}
          <FilterSelect
            label={t('ui.workbench.stream')}
            value={stream}
            onValueChange={(v) => setStream(v as StreamFilter)}
            options={[
              { value: 'all', label: t('ui.workbench.all') },
              { value: 'stdout', label: 'stdout' },
              { value: 'stderr', label: 'stderr' },
            ]}
          />
          <FilterSelect
            label={t('ui.workbench.range')}
            value={String(seconds)}
            onValueChange={(v) => setSeconds(Number(v))}
            options={[
              { value: '0', label: t('ui.workbench.allTime') },
              { value: '900', label: '15m' },
              { value: '3600', label: '1h' },
              { value: '86400', label: '24h' },
            ]}
          />
        </>
      }
    />
  )
}
