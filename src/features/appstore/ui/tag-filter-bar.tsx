import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { cn } from '@/shared/lib/utils'

interface TagFilterBarProps {
  /** [标签, 出现次数]，已按次数排好序 */
  tags: [string, number][]
  selected: Set<string>
  onToggle: (tag: string) => void
}

export function TagFilterBar({ tags, selected, onToggle }: TagFilterBarProps) {
  const { t } = useTranslation()
  if (!tags.length) return null
  const popular = tags.slice(0, 3)
  const more = tags.length > popular.length
  const tagButton = ([tag, count]: [string, number]) => (
    <button
      key={tag}
      type="button"
      title={tag}
      aria-pressed={selected.has(tag)}
      onClick={() => onToggle(tag)}
      className="flex h-7 min-w-0 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary motion-safe:transition-colors"
    >
      <span className="truncate">{tag}</span>
      <span className="text-[10px] tabular-nums opacity-70">{count}</span>
    </button>
  )

  return (
    <div className="@container flex min-w-36 flex-1 items-center gap-1">
      <div
        className={cn(
          'flex min-w-0 items-center gap-1',
          more && 'hidden @min-[14rem]:flex @max-[20rem]:[&>:nth-child(2)]:hidden @max-[26rem]:[&>:nth-child(3)]:hidden'
        )}
      >
        {popular.map(tagButton)}
      </div>
      {more && (
        <Popover>
          <PopoverTrigger render={<Button variant="ghost" size="sm" />}>
            {t('ui.appStore.moreTags')}
            {selected.size > 0 && <span className="text-primary tabular-nums">({selected.size})</span>}
            <ChevronDown />
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="max-h-[min(50vh,24rem)] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto"
          >
            <div className="flex flex-wrap gap-1">{tags.map(tagButton)}</div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
