import { MISSING_VALUE } from '@/shared/lib/format'
import { copyText } from '@/shared/lib/clipboard'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Server } from 'lucide-react'
import { EmptyState, SearchInput } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { DialogAction } from '@/shared/components/dialog-action'
import { cn } from '@/shared/lib/utils'
import type { DockerEngineInfo } from '@/types/app-bindings'

const monoFields = new Set<keyof DockerEngineInfo>([
  'server_version',
  'api_version',
  'kernel_version',
  'architecture',
  'docker_root_dir',
  'storage_driver',
  'storage_driver_status',
  'logging_driver',
  'default_runtime',
  'runtimes',
  'cgroup_driver',
  'cgroup_version',
  'labels',
  'firewall_driver',
  'firewall_info',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'cpu_set',
  'volume_plugins',
  'network_plugins',
  'authorization_plugins',
  'log_plugins',
  'security_options',
])

const groups = [
  {
    name: 'ui.engineDetails.system',
    fields: [
      ['name', 'ui.engineDetails.name'],
      ['server_version', 'ui.dashboard.version'],
      ['api_version', 'ui.dashboard.apiVersion'],
      ['os', 'ui.engineDetails.os'],
      ['os_type', 'ui.engineDetails.os_type'],
      ['os_version', 'ui.engineDetails.os_version'],
      ['kernel_version', 'ui.overview.kernel'],
      ['architecture', 'ui.engineDetails.architecture'],
      ['ncpu', 'ui.engineDetails.ncpu'],
      ['mem_total', 'ui.engineDetails.mem_total'],
      ['system_time', 'ui.engineDetails.system_time'],
    ],
  },
  {
    name: 'ui.engineDetails.workloads',
    fields: [
      ['containers', 'ui.engineDetails.containers'],
      ['containers_running', 'ui.overview.running'],
      ['containers_running_percent', 'ui.engineDetails.containers_running_percent'],
      ['containers_paused', 'ui.overview.paused'],
      ['containers_paused_percent', 'ui.engineDetails.containers_paused_percent'],
      ['containers_stopped', 'ui.overview.stopped'],
      ['containers_stopped_percent', 'ui.engineDetails.containers_stopped_percent'],
      ['images', 'ui.engineDetails.images'],
    ],
  },
  {
    name: 'ui.engineDetails.engine',
    fields: [
      ['docker_root_dir', 'ui.overview.dataDirectory'],
      ['storage_driver', 'ui.overview.storageDriver'],
      ['storage_driver_status', 'ui.engineDetails.storage_driver_status'],
      ['logging_driver', 'ui.run.logDriver'],
      ['default_runtime', 'ui.overview.defaultRuntime'],
      ['runtimes', 'ui.engineDetails.runtimes'],
      ['cgroup_driver', 'ui.overview.cgroupDriver'],
      ['cgroup_version', 'ui.engineDetails.cgroup_version'],
      ['live_restore_enabled', 'ui.engineDetails.live_restore_enabled'],
      ['experimental_build', 'ui.engineDetails.experimental_build'],
      ['debug', 'ui.engineDetails.debug'],
      ['labels', 'ui.common.labels'],
    ],
  },
  {
    name: 'ui.engineDetails.network',
    fields: [
      ['ipv4_forwarding', 'ui.engineDetails.ipv4_forwarding'],
      ['firewall_driver', 'ui.engineDetails.firewall_driver'],
      ['firewall_info', 'ui.engineDetails.firewall_info'],
      ['http_proxy', 'ui.engineDetails.http_proxy'],
      ['https_proxy', 'ui.engineDetails.https_proxy'],
      ['no_proxy', 'ui.engineDetails.no_proxy'],
    ],
  },
  {
    name: 'ui.engineDetails.limits',
    fields: [
      ['memory_limit', 'ui.engineDetails.memory_limit'],
      ['swap_limit', 'ui.engineDetails.swap_limit'],
      ['cpu_cfs_period', 'ui.engineDetails.cpu_cfs_period'],
      ['cpu_cfs_quota', 'ui.engineDetails.cpu_cfs_quota'],
      ['cpu_shares', 'ui.engineDetails.cpu_shares'],
      ['cpu_set', 'ui.engineDetails.cpu_set'],
      ['pids_limit', 'ui.engineDetails.pids_limit'],
      ['oom_kill_disable', 'ui.engineDetails.oom_kill_disable'],
    ],
  },
  {
    name: 'ui.engineDetails.plugins',
    fields: [
      ['volume_plugins', 'ui.engineDetails.volume_plugins'],
      ['network_plugins', 'ui.engineDetails.network_plugins'],
      ['authorization_plugins', 'ui.engineDetails.authorization_plugins'],
      ['log_plugins', 'ui.engineDetails.log_plugins'],
    ],
  },
  {
    name: 'ui.engineDetails.security',
    fields: [
      ['security_options', 'ui.engineDetails.security_options'],
      ['warnings', 'ui.engineDetails.warnings'],
      ['warning_details', 'ui.engineDetails.warning_details'],
    ],
  },
] as const satisfies readonly { name: string; fields: readonly (readonly [keyof DockerEngineInfo, string])[] }[]

function displayValues(value: DockerEngineInfo[keyof DockerEngineInfo]) {
  if (Array.isArray(value)) return value
  if (value == null || value === '') return []
  if (typeof value === 'number') return [value.toFixed(2) + '%']
  return [String(value)]
}

export function EngineDetailsDialog({ info, onClose }: { info: DockerEngineInfo; onClose: () => void }) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const sections = groups
    .map(({ name, fields }) => {
      const title = t(name)
      const rows = fields
        .map(([key, label]) => ({ key, label: t(label), values: displayValues(info[key]) }))
        .filter(
          ({ key, label, values }) =>
            !query || [key, label, title, ...values].some((value) => value.toLowerCase().includes(query))
        )
      return { name, title, rows }
    })
    .filter((section) => section.rows.length)
  const copy = () => copyText(JSON.stringify(info, null, 2), t('ui.engineDetails.copied'))
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('ui.engineDetails.title')}
      icon={Server}
      widthClassName="w-[min(760px,94vw)]"
      headerActions={
        <DialogAction label={t('ui.common.copyJson')} onClick={copy}>
          <Copy />
        </DialogAction>
      }
    >
      <div className="flex h-[min(64vh,620px)] flex-col gap-3">
        <SearchInput
          className="shrink-0"
          placeholder={t('ui.engineDetails.search')}
          value={search}
          onChange={setSearch}
        />
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border" key={query}>
          {sections.length === 0 && <EmptyState compact illustration="search" title={t('ui.common.noMatch')} />}
          {sections.map(({ name, title, rows }) => (
            <section key={name} className="not-first:border-t">
              <h3 className="sticky top-0 border-b bg-surface-subtle px-3 py-2 text-xs font-semibold">{title}</h3>
              <dl className="divide-y divide-border/70 px-3 text-xs leading-5 select-text">
                {rows.map(({ key, label, values }) => (
                  <div key={key} className="grid grid-cols-[30%_minmax(0,1fr)] gap-4 py-2">
                    <dt className="wrap-anywhere text-muted-foreground" title={key}>
                      {label}
                    </dt>
                    <dd
                      className={cn(
                        'wrap-anywhere whitespace-pre-wrap tabular-nums',
                        values.length > 0 && monoFields.has(key) && 'font-mono'
                      )}
                    >
                      {values.length ? values.join('\n') : MISSING_VALUE}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </StandardDialog>
  )
}
