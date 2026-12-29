import i18n from '@/app/i18n'
import { formatRelativeTime } from '@/shared/lib/datetime'

export function readingProps(staleAt?: number, title?: string) {
  if (staleAt == null) return { title }
  const lastUpdate = i18n.t('ui.stats.lastUpdate', { time: formatRelativeTime(staleAt, i18n.language) })
  return { title: title ? title + '\n' + lastUpdate : lastUpdate, style: { opacity: 0.6 } }
}
