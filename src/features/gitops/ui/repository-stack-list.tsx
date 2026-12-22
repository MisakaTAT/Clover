import { useTranslation } from 'react-i18next'
import {
  ArrowUpRight,
  Ellipsis,
  GitBranch,
  CircleHelp,
  Layers3,
  RefreshCw,
  RotateCw,
  Rocket,
  Settings2,
} from 'lucide-react'
import { Link } from 'wouter'
import { statusLabels } from '@/features/gitops/model/sync-status'
import { ToneBadge } from '@/shared/components'
import { environmentPath } from '@/shared/lib/app-router'
import { formatDateTimeString, formatRelativeTime } from '@/shared/lib/datetime'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import type { GitStackEntry } from '@/types/app-bindings'

interface ListProps {
  entries: GitStackEntry[]
  envId: string
  busy: boolean
  pendingId?: string
  onSync: (entry: GitStackEntry) => void
  onSettings: (entry: GitStackEntry) => void
  onForce: (entry: GitStackEntry) => void
}

export function RepositoryStackList({ entries, pendingId, ...props }: ListProps) {
  const { t } = useTranslation()
  return (
    <Table aria-label={t('ui.gitops.linked')} className="text-xs">
      <TableHeader>
        <TableRow className="bg-surface-subtle *:h-9 *:text-muted-foreground hover:bg-surface-subtle">
          <TableHead className="w-[21%] min-w-40 pl-4">{t('ui.gitops.stack')}</TableHead>
          <TableHead className="w-[28%] min-w-44">{t('ui.gitops.composePath')}</TableHead>
          <TableHead className="w-[14%] min-w-28">{t('ui.gitops.branch')}</TableHead>
          <TableHead className="min-w-20 @5xl:min-w-24">{t('ui.gitops.commit')}</TableHead>
          <TableHead className="min-w-20 @5xl:min-w-28">{t('ui.gitops.schedule')}</TableHead>
          <TableHead className="min-w-28 @5xl:min-w-32">{t('ui.gitops.syncStatus')}</TableHead>
          <TableHead className="min-w-20 @5xl:min-w-28">{t('ui.gitops.lastSync')}</TableHead>
          <TableHead className="sticky right-0 bg-surface-subtle pr-4 text-right @max-4xl:border-l">
            {t('ui.common.actions')}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry) => (
          <StackRow
            key={entry.binding.stack_id}
            entry={entry}
            syncing={entry.binding.stack_id === pendingId}
            {...props}
          />
        ))}
      </TableBody>
    </Table>
  )
}

type RowProps = Omit<ListProps, 'entries' | 'pendingId'> & { entry: GitStackEntry; syncing: boolean }
function StackRow({ entry, envId, busy, syncing, onSync, onSettings, onForce }: RowProps) {
  const { t, i18n } = useTranslation()
  const { stack_name: name, binding } = entry
  const {
    stack_id,
    branch,
    compose_path,
    last_commit_sha,
    last_sync_at,
    last_sync_status: status,
    last_sync_error,
    auto_sync_interval_secs: interval,
  } = binding
  const failed = status === 'deploy_failed' || status === 'error'
  const timestamp = Date.parse(last_sync_at ?? '')
  const action = t(syncing ? 'ui.gitops.syncing' : failed ? 'ui.gitops.retrySync' : 'ui.gitops.sync')
  const SyncIcon = failed && !syncing ? RotateCw : RefreshCw
  const statusText = status ? t(statusLabels[status] ?? status, { defaultValue: status }) : t('ui.gitops.error')
  return (
    <TableRow>
      <TableCell className="max-w-0 pl-4">
        <Link
          href={environmentPath(envId, 'stacks', stack_id)}
          title={name}
          className="group flex w-fit max-w-full items-center gap-2 text-sm font-medium hover:text-primary"
        >
          <Layers3 className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{name}</span>
          <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground/70 group-hover:text-primary" />
        </Link>
      </TableCell>
      <TableCell className="max-w-0">
        <code className="block truncate text-muted-foreground select-text" title={compose_path}>
          {compose_path}
        </code>
      </TableCell>
      <TableCell className="max-w-0">
        <div className="flex items-center gap-1.5 font-mono select-text" title={branch}>
          <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{branch}</span>
        </div>
      </TableCell>
      <TableCell className="font-mono select-text" title={last_commit_sha ?? undefined}>
        {last_commit_sha?.slice(0, 8) ?? '—'}
      </TableCell>
      <TableCell className="text-muted-foreground">
        {interval ? t('ui.gitops.minutes', { minutes: interval / 60 }) : t('ui.gitops.manual')}
      </TableCell>
      <TableCell>
        {syncing ? (
          <ToneBadge tone="info" pulse>
            {t('ui.gitops.syncing')}
          </ToneBadge>
        ) : last_sync_error ? (
          <Popover>
            <PopoverTrigger
              className="flex cursor-pointer items-center gap-1 rounded-md text-destructive"
              title={t('ui.common.details')}
              aria-label={statusText + ' · ' + name}
            >
              <ToneBadge dot tone="danger">
                {statusText}
              </ToneBadge>
              <CircleHelp className="size-3.5" />
            </PopoverTrigger>
            <PopoverContent className="w-80 max-w-(--available-width) p-3">
              <PopoverTitle className="wrap-anywhere">{name}</PopoverTitle>
              <p className="text-xs wrap-anywhere text-destructive select-text">
                {t(`backend.errors.${last_sync_error}.message`, { defaultValue: last_sync_error })}
              </p>
            </PopoverContent>
          </Popover>
        ) : status ? (
          <ToneBadge dot tone={failed ? 'danger' : status === 'deploying' ? 'info' : 'success'}>
            {statusText}
          </ToneBadge>
        ) : (
          '—'
        )}
      </TableCell>
      <TableCell className="text-muted-foreground">
        {last_sync_at && Number.isFinite(timestamp) ? (
          <time title={t('ui.gitops.last', { date: formatDateTimeString(last_sync_at) })} dateTime={last_sync_at}>
            {formatRelativeTime(timestamp, i18n.language)}
          </time>
        ) : (
          '—'
        )}
      </TableCell>
      <TableCell className="py-2.5 pr-4 @max-5xl:sticky @max-5xl:right-0 @max-5xl:bg-card @max-4xl:border-l">
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-primary"
            title={action}
            disabled={busy}
            aria-label={action + ' · ' + name}
            onClick={() => onSync(entry)}
          >
            <SyncIcon className={syncing ? 'size-3.5 animate-spin' : 'size-3.5'} />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={busy}
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title={t('ui.common.moreActions')}
                  aria-label={t('ui.common.moreActions') + ' · ' + name}
                />
              }
            >
              <Ellipsis className="text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-40">
              <DropdownMenuItem onClick={() => onSettings(entry)}>
                <Settings2 />
                {t('ui.gitops.settings')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => onForce(entry)}>
                <Rocket />
                {t('ui.gitops.force')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  )
}
