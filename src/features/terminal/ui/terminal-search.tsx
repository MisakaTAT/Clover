import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import type { ISearchResultChangeEvent, SearchAddon } from '@xterm/addon-search'
import { SearchInput } from '@/shared/components/search-input'
import { Button } from '@/shared/ui/button'

const darkDecorations = {
  matchBackground: '#3b82f644',
  matchBorder: '#60a5fa88',
  matchOverviewRuler: '#60a5fa',
  activeMatchBackground: '#f59e0b66',
  activeMatchBorder: '#fbbf24',
  activeMatchColorOverviewRuler: '#f59e0b',
}

const lightDecorations = {
  matchBackground: '#2563eb38',
  matchBorder: '#2563eb99',
  matchOverviewRuler: '#2563eb',
  activeMatchBackground: '#f59e0b66',
  activeMatchBorder: '#b45309',
  activeMatchColorOverviewRuler: '#d97706',
}

function isLightColor(color?: string): boolean {
  if (!color) return false
  const value = color.trim()
  let r: number
  let g: number
  let b: number
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)
  if (hex) {
    const digits = hex[1]
    if (digits.length === 3) {
      r = parseInt(digits[0] + digits[0], 16)
      g = parseInt(digits[1] + digits[1], 16)
      b = parseInt(digits[2] + digits[2], 16)
    } else {
      r = parseInt(digits.slice(0, 2), 16)
      g = parseInt(digits.slice(2, 4), 16)
      b = parseInt(digits.slice(4, 6), 16)
    }
  } else {
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(value)
    if (!rgb) return false
    r = Number(rgb[1])
    g = Number(rgb[2])
    b = Number(rgb[3])
  }
  return 0.299 * r + 0.587 * g + 0.114 * b > 150
}

interface TerminalSearchProps {
  searchInputRef: RefObject<HTMLInputElement | null>
  searchAddonRef: RefObject<SearchAddon | null>
  background?: string
  close: () => void
}

export function TerminalSearch({ searchInputRef, searchAddonRef, background, close }: TerminalSearchProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [{ resultIndex, resultCount }, setResults] = useState<ISearchResultChangeEvent>({
    resultIndex: -1,
    resultCount: 0,
  })
  const decorations = isLightColor(background) ? lightDecorations : darkDecorations
  const term = query.trim() ? query : ''
  const termRef = useRef(term)
  termRef.current = term
  const prevDecorationsRef = useRef(decorations)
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

  useEffect(() => {
    if (prevDecorationsRef.current === decorations) return
    prevDecorationsRef.current = decorations
    if (termRef.current) searchAddonRef.current?.findNext(termRef.current, { decorations, incremental: true })
  }, [decorations, searchAddonRef])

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
      className="@container absolute top-3 right-3 z-10 flex w-88 max-w-[calc(100%-1.5rem)] items-center rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg focus-within:border-ring/60 motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in-0 motion-safe:slide-in-from-top-1"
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
        className="mx-2 shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums @max-xs:mx-1 @max-xs:text-2xs"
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
