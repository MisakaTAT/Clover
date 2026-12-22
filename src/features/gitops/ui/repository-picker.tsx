import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookMarked, Plus } from 'lucide-react'
import { siBitbucket, siGitea, siGithub, siGitlab } from 'simple-icons'
import { Button } from '@/shared/ui/button'
import {
  Combobox,
  ComboboxTrigger,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from '@/shared/ui/combobox'
import type { GitRepositorySummary } from '@/types/app-bindings'

const providers = new Map([
  ['github.com', siGithub],
  ['gitlab.com', siGitlab],
  ['bitbucket.org', siBitbucket],
  ['gitea.com', siGitea],
])

function RepositoryIcon({ url }: { url: string }) {
  const host = url.match(/^(?:[a-z]+:\/\/)?(?:[^@/]+@)?([^/:]+)[:/]/i)?.[1]
  const provider = host && providers.get(host.toLowerCase())
  return provider ? (
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-4" aria-hidden>
      <path d={provider.path} />
    </svg>
  ) : (
    <BookMarked className="size-4" aria-hidden />
  )
}

interface PickerProps {
  repo: GitRepositorySummary
  repositories: GitRepositorySummary[]
  onSelect: (id: string) => void
  onAdd: () => void
}

export function RepositoryPicker({ repo, repositories, onSelect, onAdd }: PickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <Combobox<GitRepositorySummary>
      open={open}
      onOpenChange={setOpen}
      items={repositories}
      value={repo}
      onValueChange={(item) => {
        if (item) onSelect(item.id)
      }}
      itemToStringLabel={(item) => item.name}
      itemToStringValue={(item) => item.id}
      isItemEqualToValue={(item, value) => item.id === value.id}
      filter={(item, query) => {
        const term = query.trim().toLowerCase()
        return [item.name, item.url, item.default_branch].some((value) => value.toLowerCase().includes(term))
      }}
      autoHighlight
    >
      <ComboboxTrigger
        render={<Button variant="outline" />}
        className="w-56 min-w-0 shrink gap-2 font-semibold"
        title={repo.name}
        aria-label={t('ui.gitops.choose') + ' · ' + repo.name}
      >
        <RepositoryIcon url={repo.url} />
        <span className="flex-1 truncate text-left">{repo.name}</span>
      </ComboboxTrigger>
      <ComboboxContent className="w-84 min-w-0">
        <ComboboxInput
          showTrigger={false}
          name="repo-search"
          aria-label={t('ui.gitops.search')}
          placeholder={t('ui.gitops.search')}
        />
        <ComboboxEmpty>{t('ui.common.noMatch')}</ComboboxEmpty>
        <ComboboxList
          aria-label={t('ui.gitops.repositories')}
          className="max-h-[min(18rem,calc(var(--available-height)-5rem))]"
        >
          {(item: GitRepositorySummary) => (
            <ComboboxItem key={item.id} value={item} title={item.url} className="gap-3 py-2 pr-8 pl-2.5">
              <RepositoryIcon url={item.url} />
              <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
              <span className="max-w-28 truncate font-mono text-xs text-muted-foreground">{item.default_branch}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
        <div className="border-t p-1">
          <Button
            variant="ghost"
            className="w-full justify-start"
            onClick={() => {
              setOpen(false)
              onAdd()
            }}
          >
            <Plus />
            {t('ui.gitops.add')}
          </Button>
        </div>
      </ComboboxContent>
    </Combobox>
  )
}
