import type { ColumnSizingState } from '@tanstack/react-table'
import { useLayoutEffect, useRef, useState } from 'react'

// Keep intrinsic columns wide enough for rows that have scrolled out of the window.
// Reset that high-water mark when the result set or visible content columns change.
export function useTableViewport(data: unknown[], contentIds: string, overrides?: ColumnSizingState) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [measurement, setMeasurement] = useState<{
    data: unknown[]
    contentIds: string
    overrides?: ColumnSizingState
    widths: ColumnSizingState
  }>()
  const active = data.length > 0
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let previous = -1
    const updateScroll = () => {
      el.toggleAttribute('data-scroll-start', el.scrollLeft > 1)
      el.toggleAttribute('data-scroll-end', el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    }
    const read = () => {
      const next = el.clientWidth
      if (next !== previous) {
        previous = next
        setWidth(next)
      }
      updateScroll()
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    const table = el.querySelector('table')
    if (table) observer.observe(table)
    el.addEventListener('scroll', updateScroll, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', updateScroll)
    }
  }, [active, contentIds, overrides])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !contentIds) return
    const ids = new Set(contentIds.split(','))
    const heads = Array.from(el.querySelectorAll<HTMLTableCellElement>('thead th[data-column]')).filter((th) =>
      ids.has(th.dataset.column!)
    )
    const measured: ColumnSizingState = {}
    const read = () => {
      let changed = false
      for (const head of heads) {
        const id = head.dataset.column!
        const size = head.getBoundingClientRect().width
        if (size <= (measured[id] ?? 0)) continue
        measured[id] = size
        changed = true
      }
      if (changed) setMeasurement({ data, contentIds, overrides, widths: { ...measured } })
    }
    const observer = new ResizeObserver(read)
    for (const head of heads) observer.observe(head)
    read()
    return () => observer.disconnect()
  }, [data, contentIds, overrides])
  const content =
    measurement?.data === data && measurement.contentIds === contentIds && measurement.overrides === overrides
      ? measurement.widths
      : undefined
  return { ref, width, content }
}
