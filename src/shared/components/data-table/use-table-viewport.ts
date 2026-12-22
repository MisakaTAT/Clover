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
    const read = () => {
      const next = el.clientWidth
      if (next === previous) return
      previous = next
      setWidth(next)
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [active])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !contentIds || typeof ResizeObserver === 'undefined') return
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
