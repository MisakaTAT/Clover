import { MISSING_VALUE } from '@/shared/lib/format'
import { translateErrorCode } from '@/shared/lib/errors'
import { useTranslation } from 'react-i18next'
import { Ellipsis, GitBranch, CircleHelp, RefreshCw, RotateCcw, Rocket, Settings2 } from 'lucide-react'
import { Link } from 'wouter'
import { statusLabels, syncFailed } from '@/features/gitops/model/sync-status'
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/components/table'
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
          <TableHead className="w-[22%] min-w-44 pl-4">{t('ui.gitops.stack')}</TableHead>
          <TableHead className="w-36 min-w-32">{t('ui.gitops.syncStatus')}</TableHead>
          <TableHead className="w-28 min-w-24">{t('ui.gitops.lastSync')}</TableHead>
          <TableHead className="w-26 min-w-24">{t('ui.gitops.schedule')}</TableHead>
          <TableHead className="w-[14%] min-w-28">{t('ui.gitops.branch')}</TableHead>
          <TableHead className="w-22 min-w-22">{t('ui.gitops.commit')}</TableHead>
          <TableHead className="w-[24%] min-w-44">{t('ui.gitops.composePath')}</TableHead>
          <TableHead pinned className="w-22 min-w-22 pr-4 text-right @max-4xl:border-l">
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
  const failed = syncFailed(status)
  const timestamp = Date.parse(last_sync_at ?? '')
  const action = t(syncing ? 'ui.gitops.syncing' : failed ? 'ui.gitops.retrySync' : 'ui.gitops.sync')
  const SyncIcon = failed && !syncing ? RotateCcw : RefreshCw
  const statusLabel = status ? statusLabels.get(status) : undefined
  const statusText = statusLabel ? t(statusLabel) : status || t('ui.gitops.error')
  return (
    <TableRow>
      <TableCell className="max-w-0 pl-4">
        <Link
          href={environmentPath(envId, 'stacks', stack_id)}
          title={name}
          className="block w-fit max-w-full truncate text-sm hover:underline"
        >
          {name}
        </Link>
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
                {translateErrorCode(last_sync_error)}
              </p>
            </PopoverContent>
          </Popover>
        ) : status ? (
          <ToneBadge dot tone={failed ? 'danger' : status === 'deploying' ? 'info' : statusLabel ? 'success' : 'muted'}>
            {statusText}
          </ToneBadge>
        ) : (
          MISSING_VALUE
        )}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {last_sync_at && Number.isFinite(timestamp) ? (
          <time title={t('ui.gitops.last', { date: formatDateTimeString(last_sync_at) })} dateTime={last_sync_at}>
            {formatRelativeTime(timestamp, i18n.language)}
          </time>
        ) : (
          MISSING_VALUE
        )}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {interval ? t('ui.gitops.minutes', { minutes: interval / 60 }) : t('ui.gitops.manual')}
      </TableCell>
      <TableCell className="max-w-0">
        <div className="flex items-center gap-1.5 font-mono select-text" title={branch}>
          <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{branch}</span>
        </div>
      </TableCell>
      <TableCell title={last_commit_sha ?? undefined}>
        {last_commit_sha ? <span className="font-mono select-text">{last_commit_sha.slice(0, 8)}</span> : MISSING_VALUE}
      </TableCell>
      <TableCell className="max-w-0">
        <code className="block truncate text-muted-foreground select-text" title={compose_path}>
          {compose_path}
        </code>
      </TableCell>
      <TableCell pinned className="py-2.5 pr-4 @max-4xl:border-l">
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
