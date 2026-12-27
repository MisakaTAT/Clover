import { MISSING_VALUE } from '@/shared/lib/format'
import { useWatch, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { DaemonSettings } from '@/types/app-bindings'
import { Details } from '@/shared/components/expandable'
import {
  daemonSettingsToFormValues,
  formValuesToDaemonUpdate,
  type DockerDaemonFormValues,
} from '@/features/engine/model/daemon-schema'

export function DaemonChanges({
  current,
  control,
}: {
  current: DaemonSettings
  control: Control<DockerDaemonFormValues>
}) {
  const { t } = useTranslation()
  const draft = useWatch({ control })
  const saved = daemonSettingsToFormValues(current)
  const before = formValuesToDaemonUpdate(saved, null)
  const after = formValuesToDaemonUpdate({ ...saved, ...draft }, null)
  const enabled = (flag: boolean) => t(flag ? 'ui.common.enabled' : 'ui.common.disabled')
  const fallback = t('ui.common.default')
  const allRows: Array<[string, string, string, 'mono' | 'nums' | undefined]> = [
    [t('ui.daemon.mirrors'), before.mirror_urls.join('\n'), after.mirror_urls.join('\n'), 'mono'],
    [t('ui.daemon.socketPath'), before.socket_path || fallback, after.socket_path || fallback, 'mono'],
    ['cgroup driver', before.cgroup_driver || fallback, after.cgroup_driver || fallback, 'mono'],
    ['Live restore', enabled(before.live_restore), enabled(after.live_restore), undefined],
    [t('ui.daemon.logRotation'), enabled(before.log_rotation), enabled(after.log_rotation), undefined],
    [
      t('ui.daemon.maxSize'),
      before.log_rotation ? before.log_max_size : '',
      after.log_rotation ? after.log_max_size : '',
      'mono',
    ],
    [
      t('ui.daemon.maxFiles'),
      before.log_rotation ? before.log_max_file : '',
      after.log_rotation ? after.log_max_file : '',
      'nums',
    ],
  ]
  const rows = allRows.filter(([, from, to]) => from !== to)
  if (!rows.length) return null
  const valueClass = (value: string, format: 'mono' | 'nums' | undefined) => {
    if (!value || value === fallback) return undefined
    if (format === 'mono') return 'font-mono'
    if (format === 'nums') return 'tabular-nums'
    return undefined
  }
  return (
    <Details className="mb-3 rounded-lg border bg-muted/20 text-sm">
      <summary className="cursor-pointer px-4 py-3 font-medium tabular-nums">
        {t('ui.daemon.preview')} ({rows.length})
      </summary>
      <table className="w-full table-fixed text-left text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="w-1/4 px-4 pb-2 font-medium">
              {t('ui.common.name')}
            </th>
            <th scope="col" className="px-3 pb-2 font-medium">
              {t('ui.daemon.before')}
            </th>
            <th scope="col" className="px-3 pb-2 font-medium">
              {t('ui.daemon.after')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, from, to, format]) => (
            <tr key={name} className="border-t align-top wrap-anywhere">
              <th scope="row" className="px-4 py-2 font-medium">
                {name}
              </th>
              <td
                className={
                  'px-3 py-2 whitespace-pre-wrap text-muted-foreground select-text ' + (valueClass(from, format) ?? '')
                }
              >
                {from || MISSING_VALUE}
              </td>
              <td className={'px-3 py-2 whitespace-pre-wrap select-text ' + (valueClass(to, format) ?? '')}>
                {to || MISSING_VALUE}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Details>
  )
}
