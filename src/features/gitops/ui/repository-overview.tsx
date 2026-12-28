import { copyText } from '@/shared/lib/clipboard'
import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CalendarClock, Ellipsis, Copy, GitBranch, Info, KeyRound, Loader2, Pencil, Trash2, Zap } from 'lucide-react'
import { RepositoryPicker } from '@/features/gitops/ui/repository-picker'
import { authLabels } from '@/features/gitops/model/repository-form'
import { toast } from '@/shared/components'
import { formatDateTimeString } from '@/shared/lib/datetime'
import { toastAppError } from '@/shared/lib/errors'
import { Button } from '@/shared/ui/button'
import { ButtonGroup } from '@/shared/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/shared/ui/popover'
import { commands, type GitRepositorySummary } from '@/types/app-bindings'

interface OverviewProps {
  repo: GitRepositorySummary
  repositories: GitRepositorySummary[]
  onSelect: (id: string) => void
  onAdd: () => void
  removing: boolean
  onEdit: () => void
  onRemove: () => void
}

export function RepositoryOverview({ repo, repositories, onSelect, onAdd, ...actions }: OverviewProps) {
  const { t } = useTranslation()
  return (
    <header className="@container flex items-center justify-between gap-4">
      <ButtonGroup className="min-w-0 @xl:shrink-0" aria-label={t('ui.gitops.repository')}>
        <RepositoryPicker repo={repo} repositories={repositories} onSelect={onSelect} onAdd={onAdd} />
        <RepositoryActions key={repo.id + repo.updated_at} repo={repo} {...actions} />
      </ButtonGroup>
      <RepositoryDetails key={repo.id} repo={repo} />
    </header>
  )
}

function RepositoryActions({
  repo,
  removing,
  onEdit,
  onRemove,
}: Pick<OverviewProps, 'repo' | 'removing' | 'onEdit' | 'onRemove'>) {
  const { t } = useTranslation()
  const test = useMutation({
    mutationFn: () => commands.testGitRepository(repo.id),
    onSuccess: ({ reachable, branches }) => {
      const options = { description: repo.name }
      if (!reachable) {
        toast.error(t('ui.environmentDialog.testFailed'), options)
      } else if (!branches.includes(repo.default_branch)) {
        toast.warning(t('ui.gitops.missingBranch', { branch: repo.default_branch }), options)
      } else {
        toast.success(
          t(branches.length === 1 ? 'ui.gitops.connected_one' : 'ui.gitops.connected_other', {
            count: branches.length,
          }),
          options
        )
      }
    },
    onError: (error) => toastAppError(error, t('ui.environmentDialog.testFailed')),
  })

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={removing || test.isPending}
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label={t('ui.common.moreActions')}
            title={t('ui.common.moreActions')}
          />
        }
      >
        {test.isPending ? <Loader2 className="animate-spin" /> : <Ellipsis />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-40">
        <DropdownMenuItem onClick={() => test.mutate()}>
          <Zap />
          {t('ui.gitops.test')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEdit}>
          <Pencil />
          {t('ui.gitops.edit')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <Trash2 />
          {t('ui.common.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RepositoryDetails({ repo }: { repo: GitRepositorySummary }) {
  const { t } = useTranslation()

  const details = [
    { icon: GitBranch, label: t('ui.gitops.defaultBranch'), value: repo.default_branch, mono: true },
    { icon: KeyRound, label: t('ui.gitops.auth'), value: t(authLabels[repo.auth_type]), username: repo.username },
    { icon: CalendarClock, label: t('ui.gitops.updated'), value: formatDateTimeString(repo.updated_at) },
  ]
  const copyButton = (
    <Button
      aria-label={t('ui.common.copy')}
      title={t('ui.common.copy')}
      variant="ghost"
      size="icon-xs"
      onClick={() => void copyText(repo.url, t('ui.gitops.copied'))}
    >
      <Copy className="size-3.5" />
    </Button>
  )

  return (
    <div className="motion-enter flex min-w-8 items-center justify-end gap-3 text-xs text-muted-foreground @5xl:gap-5">
      <div className="hidden min-w-0 items-center gap-1 @xl:flex">
        <code className="truncate select-text" title={repo.url}>
          {repo.url}
        </code>
        {copyButton}
      </div>
      <dl className="hidden shrink-0 items-center gap-5 border-l pl-5 @5xl:flex">
        {details.map(({ icon: Icon, label, value, username, mono }) => (
          <div
            key={label}
            className="group flex items-center gap-1.5"
            title={[label, value, username].filter(Boolean).join('\n')}
          >
            <dt className="flex items-center gap-1.5">
              <Icon className="size-3.5" />
              <span className="sr-only @7xl:group-last:not-sr-only">{label}</span>
            </dt>
            <dd className="flex max-w-32 items-baseline gap-2 tabular-nums select-text @6xl:max-w-44">
              <span className={mono ? 'truncate font-mono' : 'truncate'}>{value}</span>
              {username && <code className="truncate text-foreground">{username}</code>}
            </dd>
          </div>
        ))}
      </dl>
      <Popover>
        <PopoverTrigger
          render={<Button variant="ghost" size="icon" className="@5xl:hidden" />}
          aria-label={t('ui.common.details')}
          title={t('ui.common.details')}
        >
          <Info />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 max-w-(--available-width) p-4">
          <PopoverTitle className="wrap-anywhere">{repo.name}</PopoverTitle>
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <code className="flex-1 wrap-anywhere select-text">{repo.url}</code>
            {copyButton}
          </div>
          <dl className="space-y-2 border-t pt-3 text-xs">
            {details.map(({ label, value, username, mono }) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd className="text-right wrap-anywhere tabular-nums select-text">
                  {mono ? <span className="font-mono">{value}</span> : value}
                  {username && <code className="block text-muted-foreground">{username}</code>}
                </dd>
              </div>
            ))}
          </dl>
        </PopoverContent>
      </Popover>
    </div>
  )
}
