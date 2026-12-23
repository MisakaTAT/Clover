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
  const rows = [
    [t('ui.daemon.mirrors'), before.mirror_urls.join('\n'), after.mirror_urls.join('\n')],
    [t('ui.daemon.socketPath'), before.socket_path || fallback, after.socket_path || fallback],
    ['cgroup driver', before.cgroup_driver || fallback, after.cgroup_driver || fallback],
    ['Live restore', enabled(before.live_restore), enabled(after.live_restore)],
    [t('ui.daemon.logRotation'), enabled(before.log_rotation), enabled(after.log_rotation)],
    [
      t('ui.daemon.maxSize'),
      before.log_rotation ? before.log_max_size : '',
      after.log_rotation ? after.log_max_size : '',
    ],
    [
      t('ui.daemon.maxFiles'),
      before.log_rotation ? before.log_max_file : '',
      after.log_rotation ? after.log_max_file : '',
    ],
  ].filter(([, from, to]) => from !== to)
  if (!rows.length) return null
  return (
    <Details className="mb-3 rounded-lg border bg-muted/20 text-sm">
      <summary className="cursor-pointer px-4 py-3 font-medium">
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
          {rows.map(([name, from, to]) => (
            <tr key={name} className="border-t align-top wrap-anywhere">
              <th scope="row" className="px-4 py-2 font-medium">
                {name}
              </th>
              <td className="px-3 py-2 whitespace-pre-wrap text-muted-foreground select-text">{from || '—'}</td>
              <td className="px-3 py-2 whitespace-pre-wrap select-text">{to || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Details>
  )
}
