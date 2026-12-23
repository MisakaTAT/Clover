import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Download, X } from 'lucide-react'
import type { useTerminalRenderer } from '@/features/terminal/ui/use-terminal-renderer'
import { saveTextFile } from '@/shared/lib/file-dialogs'
import { SearchInput } from '@/shared/components/search-input'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'

const decorations = {
  matchBackground: '#3b82f633',
  matchOverviewRuler: '#3b82f6',
  activeMatchBackground: '#f59e0b55',
  activeMatchColorOverviewRuler: '#f59e0b',
}

export function TerminalSearch({
  searchAddonRef,
  serializeAddonRef,
  close,
}: Pick<ReturnType<typeof useTerminalRenderer>, 'searchAddonRef' | 'serializeAddonRef'> & { close: () => void }) {
  const { t } = useTranslation()
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResultIndex, setSearchResultIndex] = useState(0)
  const [searchResultCount, setSearchResultCount] = useState(0)
  const [toolStatus, setToolStatus] = useState('')
  useEffect(() => {
    if (!toolStatus) return
    const timer = window.setTimeout(() => setToolStatus(''), 1800)
    return () => window.clearTimeout(timer)
  }, [toolStatus])

  useEffect(() => {
    searchInputRef.current?.focus()
    const addon = searchAddonRef.current
    const listener = addon?.onDidChangeResults(({ resultIndex, resultCount }) => {
      setSearchResultIndex(resultCount > 0 ? resultIndex + 1 : 0)
      setSearchResultCount(resultCount)
    })
    return () => {
      listener?.dispose()
      addon?.clearDecorations()
    }
  }, [searchAddonRef])
  function runSearch(term: string, direction: 'next' | 'previous' = 'next') {
    const addon = searchAddonRef.current
    if (!term.trim()) {
      addon?.clearDecorations()
      setSearchResultIndex(0)
      setSearchResultCount(0)
    } else if (direction === 'previous') addon?.findPrevious(term, { decorations })
    else addon?.findNext(term, { decorations })
  }
  async function downloadExport(content: string, filename: string) {
    try {
      if (!(await saveTextFile(filename, content))) return
      setToolStatus(t('ui.terminal.exportDone'))
    } catch {
      setToolStatus(t('ui.terminal.exportFailed'))
    }
  }

  return (
    <div className="motion-enter pointer-events-auto flex items-center gap-1.5 rounded-lg border border-border/70 bg-background/85 px-1.5 py-1 backdrop-blur-sm">
      <div className="flex items-center gap-1.5">
        <SearchInput
          ref={searchInputRef}
          value={searchQuery}
          onChange={(nextQuery) => {
            setSearchQuery(nextQuery)
            runSearch(nextQuery)
          }}
          size="sm"
          placeholder={t('ui.terminal.searchPlaceholder')}
          className="w-48"
          inputClassName="rounded-md border-border bg-card/80 py-0 text-sm"
          name="terminal-search"
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              runSearch(searchQuery, event.shiftKey ? 'previous' : 'next')
            }
            if (event.key === 'Escape') close()
          }}
        />
        <span className="min-w-10 text-center text-[11px] text-muted-foreground">
          {searchResultCount > 0 ? `${searchResultIndex}/${searchResultCount}` : '0/0'}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={t('ui.workbench.previous')}
          onClick={() => runSearch(searchQuery, 'previous')}
        >
          <ChevronDown className="rotate-180" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={t('ui.workbench.next')}
          onClick={() => runSearch(searchQuery, 'next')}
        >
          <ChevronDown />
        </Button>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button type="button" variant="outline" size="icon-sm" aria-label={t('ui.common.export')} />}
        >
          <Download />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-40">
          <DropdownMenuItem
            onClick={() => {
              const content = serializeAddonRef.current?.serialize()
              if (!content) return
              downloadExport(content, 'terminal.txt')
            }}
          >
            {t('ui.terminal.exportTxt')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              const content = serializeAddonRef.current?.serializeAsHTML()
              if (!content) return
              downloadExport(content, 'terminal.html')
            }}
          >
            {t('ui.terminal.exportHtml')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button type="button" variant="outline" size="icon-sm" aria-label={t('ui.common.close')} onClick={close}>
        <X />
      </Button>

      {toolStatus ? <span className="text-xs text-muted-foreground">{toolStatus}</span> : null}
    </div>
  )
}
