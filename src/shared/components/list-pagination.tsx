import type { KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/shared/ui/pagination'

function pageNumbers(current: number, last: number) {
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  if (current <= 4) return [1, 2, 3, 4, 5, null, last]
  if (current >= last - 3) return [1, null, last - 4, last - 3, last - 2, last - 1, last]
  return [1, null, current - 1, current, current + 1, null, last]
}

interface ListPaginationProps {
  label: string
  previousText: string
  nextText: string
  offset: number
  total: number
  pageSize: number
  onPage: (offset: number) => void
}

export function ListPagination({
  label,
  previousText,
  nextText,
  offset,
  total,
  pageSize,
  onPage,
}: ListPaginationProps) {
  const { t } = useTranslation()
  const current = offset / pageSize + 1
  const last = Math.ceil(total / pageSize)
  const linkProps = (target: number) => {
    const disabled = target < 1 || target > last
    return {
      'aria-disabled': disabled,
      tabIndex: disabled ? -1 : 0,
      // PaginationLink renders an anchor without an href for in-memory navigation.
      onKeyDown: (event: KeyboardEvent<HTMLAnchorElement>) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.currentTarget.click()
        }
      },
      onClick: () => {
        if (!disabled) onPage((target - 1) * pageSize)
      },
    }
  }
  const direction = (step: number) => {
    const text = step < 0 ? previousText : nextText
    return {
      ...linkProps(current + step),
      text,
      'aria-label': text,
      className:
        'h-7 text-xs aria-disabled:pointer-events-none aria-disabled:opacity-40 @max-xl:size-7 @max-xl:p-0! @max-xl:[&>span]:hidden',
    }
  }
  return (
    <footer className="@container shrink-0 border-t px-4 py-2 text-xs text-muted-foreground tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span aria-live="polite">
          {t('ui.activity.range', { from: offset + 1, to: Math.min(offset + pageSize, total), total })}
        </span>
        {last > 1 && (
          <Pagination className="mx-0 w-auto" aria-label={label}>
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious {...direction(-1)} />
              </PaginationItem>
              {pageNumbers(current, last).map((page, index) => (
                <PaginationItem key={page ?? 'gap' + index}>
                  {page === null ? (
                    <PaginationEllipsis className="size-6" />
                  ) : (
                    <PaginationLink
                      size="icon-sm"
                      className="w-auto min-w-7 px-1.5 text-xs aria-[current=page]:text-foreground"
                      isActive={page === current}
                      {...linkProps(page)}
                    >
                      {page}
                    </PaginationLink>
                  )}
                </PaginationItem>
              ))}
              <PaginationItem>
                <PaginationNext {...direction(1)} />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        )}
      </div>
    </footer>
  )
}
