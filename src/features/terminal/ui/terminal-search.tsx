import { useEffect, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import type { ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search'
import { SearchInput } from '@/shared/components/search-input'
import { Button } from '@/shared/ui/button'

const decorations = {
  matchBackground: '#3b82f633',
  matchOverviewRuler: '#3b82f6',
  activeMatchBackground: '#f59e0b55',
  activeMatchBorder: '#f59e0b',
  activeMatchColorOverviewRuler: '#f59e0b',
}

interface TerminalSearchProps {
  searchInputRef: RefObject<HTMLInputElement | null>
  searchAddonRef: RefObject<SearchAddon | null>
  close: () => void
}

export function TerminalSearch({ searchInputRef, searchAddonRef, close }: TerminalSearchProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [{ resultIndex, resultCount }, setResults] = useState<ISearchResultChangeEvent>({
    resultIndex: -1,
    resultCount: 0,
  })
  const term = query.trim() ? query : ''
  const canNavigate = !!term && resultCount > 0
  let summary = ''
  if (term) {
    summary = t('ui.terminal.noMatches')
    if (resultCount) summary = resultIndex < 0 ? resultCount + '+' : resultIndex + 1 + ' / ' + resultCount
  }

  useEffect(() => {
    const addon = searchAddonRef.current
    const listener = addon?.onDidChangeResults(setResults)
    return () => {
      listener?.dispose()
      addon?.clearDecorations()
    }
  }, [searchAddonRef])

  function clearMatches() {
    // An empty search also clears xterm's selection underneath the active match.
    if (term) searchAddonRef.current?.findNext('')
  }

  function dismiss() {
    clearMatches()
    close()
  }

  function navigate(previous: boolean) {
    if (!canNavigate) return
    if (previous) searchAddonRef.current?.findPrevious(term, { decorations })
    else searchAddonRef.current?.findNext(term, { decorations })
    searchInputRef.current?.focus()
  }

  return (
    <div
      role="search"
      aria-label={t('ui.terminal.searchPlaceholder')}
      className="motion-enter @container absolute top-3 right-3 z-10 flex w-88 max-w-[calc(100%-1.5rem)] items-center rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg focus-within:border-ring/60"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        dismiss()
      }}
    >
      <SearchInput
        ref={searchInputRef}
        name="terminal-search"
        autoFocus
        size="sm"
        value={query}
        placeholder={t('ui.terminal.searchPlaceholder')}
        className="min-w-0 flex-1 @max-xs:[&>svg]:hidden"
        inputClassName="border-0 bg-transparent text-sm focus-visible:ring-0 @max-xs:pl-2 dark:bg-transparent"
        onChange={(value) => {
          setQuery(value)
          if (value.trim()) searchAddonRef.current?.findNext(value, { decorations, incremental: true })
          else {
            clearMatches()
            searchInputRef.current?.focus()
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          navigate(event.shiftKey)
        }}
      />
      <span
        role="status"
        className="mx-2 shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums @max-xs:mx-1 @max-xs:text-[11px]"
      >
        {summary}
      </span>
      <span className="mr-1 h-4 w-px bg-border" aria-hidden />
      <Button
        variant="ghost"
        size="icon-sm"
        className="@max-xs:size-6"
        title={t('ui.workbench.previous') + ' (Shift + Enter)'}
        aria-label={t('ui.workbench.previous')}
        disabled={!canNavigate}
        onClick={() => navigate(true)}
      >
        <ChevronUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="@max-xs:size-6"
        title={t('ui.workbench.next') + ' (Enter)'}
        aria-label={t('ui.workbench.next')}
        disabled={!canNavigate}
        onClick={() => navigate(false)}
      >
        <ChevronDown />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="@max-xs:size-6"
        title={t('ui.common.close') + ' (Esc)'}
        aria-label={t('ui.common.close')}
        onClick={dismiss}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  )
}
