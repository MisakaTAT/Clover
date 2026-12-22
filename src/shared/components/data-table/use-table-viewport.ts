import type { Column, ColumnSizingState } from '@tanstack/react-table'
import type { RefObject } from 'react'
import { useLayoutEffect, useRef, useState } from 'react'

// Window only uniform, single-line rows. Variable-height tables keep native layout.
export function useTableViewport(count: number, rowHeight?: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ width: 0, top: 0, height: 0 })
  const active = count > 0
  const virtual = rowHeight && count > 100 ? rowHeight : 0
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const width = el.clientWidth
      const height = virtual ? el.clientHeight : 0
      const top = virtual ? Math.floor(el.scrollTop / virtual) : 0
      setViewport((prev) =>
        prev.width === width && prev.top === top && prev.height === height ? prev : { width, height, top }
      )
    }
    read()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    observer?.observe(el)
    if (virtual) el.addEventListener('scroll', read, { passive: true })
    return () => {
      observer?.disconnect()
      el.removeEventListener('scroll', read)
    }
  }, [active, virtual])
  const overscan = 8
  const size = virtual ? Math.ceil((viewport.height || 800) / virtual) : count
  const first = Math.min(viewport.top, Math.max(0, count - size))
  const start = virtual ? Math.max(0, first - overscan) : 0
  const end = virtual ? Math.min(count, first + size + overscan) : count
  return { ref, width: viewport.width, start, end, before: start * virtual, after: (count - end) * virtual }
}

// Read the browser's intrinsic column widths from the header only. Data refreshes
// that don't change a column's width never need a measurement pass.
export function useContentWidths<T>(ref: RefObject<HTMLDivElement | null>, columns: Column<T>[], active: boolean) {
  const [widths, setWidths] = useState<ColumnSizingState>({})
  const contentIds = columns
    .filter((c) => c.columnDef.meta?.layout === 'content')
    .map((c) => c.id)
    .join(',')
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !contentIds || typeof ResizeObserver === 'undefined') return
    const ids = new Set(contentIds.split(','))
    const heads = Array.from(el.querySelectorAll<HTMLTableCellElement>('thead th[data-column]')).filter((th) =>
      ids.has(th.dataset.column!)
    )
    const read = () => {
      const next = Object.fromEntries(heads.map((th) => [th.dataset.column!, th.getBoundingClientRect().width]))
      setWidths((previous) => (Object.keys(next).every((id) => previous[id] === next[id]) ? previous : next))
    }
    const observer = new ResizeObserver(read)
    for (const head of heads) observer.observe(head)
    read()
    return () => observer.disconnect()
  }, [active, ref, contentIds])
  return widths
}
