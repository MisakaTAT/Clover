import { AutoHeight } from '@/shared/components/expandable'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ChevronRight, CornerDownLeft, X } from 'lucide-react'
import { DialogClose, DialogContent, DialogTitle } from '@/shared/components/dialog'
import { Kbd } from '@/shared/ui/kbd'
import { cn } from '@/shared/lib/utils'
import type { Command } from '@/features/command-palette/model/command'
import { commandGroups } from '@/features/command-palette/model/command-search'
import { recentCommands, rememberCommand } from '@/features/command-palette/model/recent-commands'
import { useCommands } from '@/features/command-palette/model/use-commands'

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const commands = useCommands()
  return <CommandList commands={commands} onClose={onClose} />
}

const labels = {
  recent: 'ui.palette.recent',
  environment: 'ui.palette.environments',
  action: 'ui.palette.actions',
  navigation: 'ui.nav.navigation',
} as const

function CommandList({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const { t } = useTranslation()
  const listId = useId()
  const [recent] = useState(recentCommands)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const pointerSelection = useRef(false)
  const groups = commandGroups(commands, query, recent)
  const items = groups.flatMap((group) => group.items)
  const active = selected < items.length ? selected : 0

  useEffect(() => {
    if (pointerSelection.current) return
    if (active === 0 && list.current) list.current.scrollTop = 0
    else list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, query])

  const run = (command: Command) => {
    rememberCommand(command.id)
    onClose()
    command.execute()
  }
  let cursor = 0
  return (
    <DialogContent
      className="top-[14%] flex! w-[36rem] max-w-[calc(100%-2rem)] translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[calc(100%-2rem)]"
      showCloseButton={false}
    >
      <DialogTitle className="sr-only">{t('ui.palette.title')}</DialogTitle>
      <div className="flex h-13 shrink-0 items-center gap-2.5 border-b px-4">
        <ChevronRight className="size-5 shrink-0 text-primary" aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-label={t('ui.palette.title')}
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={items.length ? listId + '-' + active : undefined}
          value={query}
          onChange={(event) => {
            pointerSelection.current = false
            setQuery(event.target.value)
            setSelected(0)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !items.length) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              pointerSelection.current = false
              const step = event.key === 'ArrowDown' ? 1 : -1
              setSelected((active + step + items.length) % items.length)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              run(items[active])
            }
          }}
          placeholder={t('ui.palette.placeholder')}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
        <DialogClose
          aria-label={t('ui.palette.hintClose')}
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </DialogClose>
      </div>
      <AutoHeight
        id={listId}
        role="listbox"
        aria-label={t('ui.palette.title')}
        ref={list}
        className="max-h-[min(56dvh,25rem)]"
        innerClassName="p-1.5"
      >
        {!items.length && (
          <div role="status" className="py-10 text-center text-sm text-muted-foreground">
            {t('ui.palette.noResults')}
          </div>
        )}
        {groups.map(({ kind, items: entries }) => {
          const label = kind === 'matches' ? undefined : t(labels[kind])
          return (
            <div key={kind} role="group" aria-label={label} className="mb-1 last:mb-0">
              {label && <div className="px-3 pt-2.5 pb-1.5 text-xs font-medium text-muted-foreground">{label}</div>}
              {entries.map((item) => {
                const index = cursor++
                const Icon = item.icon
                const highlighted = index === active
                return (
                  <button
                    type="button"
                    role="option"
                    id={listId + '-' + index}
                    key={item.id}
                    aria-selected={highlighted}
                    tabIndex={-1}
                    onMouseMove={() => {
                      pointerSelection.current = true
                      setSelected(index)
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => run(item)}
                    className={cn(
                      'flex h-9 w-full items-center gap-3 rounded-md px-3 text-left text-compact motion-safe:transition-colors motion-safe:duration-100',
                      highlighted && 'bg-primary/10'
                    )}
                  >
                    <Icon
                      className={cn('size-4 shrink-0', highlighted ? 'text-primary' : 'text-muted-foreground')}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate">{item.title}</span>
                    {item.context && (
                      <span className="max-w-[40%] truncate text-xs text-muted-foreground">{item.context}</span>
                    )}
                    <CornerDownLeft
                      className={cn('size-3.5 shrink-0 text-primary', !highlighted && 'invisible')}
                      aria-hidden
                    />
                  </button>
                )
              })}
            </div>
          )
        })}
      </AutoHeight>
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-t px-4 text-xs text-muted-foreground">
        <Kbd>
          <ArrowUp />
        </Kbd>
        <Kbd>
          <ArrowDown />
        </Kbd>
        {t('ui.palette.hintSelect')}
        <Kbd className="ml-3">
          <CornerDownLeft />
        </Kbd>
        {t('ui.palette.hintOpen')}
        <Kbd className="ml-auto font-hotkey">Esc</Kbd>
        {t('ui.palette.hintClose')}
      </div>
    </DialogContent>
  )
}
