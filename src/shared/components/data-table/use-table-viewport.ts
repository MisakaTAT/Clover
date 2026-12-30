import type { ColumnSizingState } from '@tanstack/react-table'
import { useLayoutEffect, useRef, useState } from 'react'

// Keep intrinsic columns wide enough for rows that have scrolled out of the window.
// Reset that high-water mark when the result set or visible content columns change.
export function useTableViewport(
  data: unknown[],
  contentIds: string,
  overrides?: ColumnSizingState,
  startEdgeId?: string,
  endEdgeId?: string
) {
  const wrapRef = useRef<HTMLDivElement>(null)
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
    const table = el.querySelector('table')
    const heads = Array.from(el.querySelectorAll<HTMLTableCellElement>('thead th[data-column]'))
    const startTh = startEdgeId ? heads.find((th) => th.dataset.column === startEdgeId) : undefined
    const endTh = endEdgeId ? heads.find((th) => th.dataset.column === endEdgeId) : undefined
    let previous = -1
    const updateScroll = () => {
      el.toggleAttribute('data-scroll-start', el.scrollLeft > 1)
      el.toggleAttribute('data-scroll-end', el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    }
    const updateEdges = () => {
      const wrap = wrapRef.current
      if (!wrap || !table) return
      const elRect = el.getBoundingClientRect()
      const height = Math.min(table.getBoundingClientRect().height, el.clientHeight)
      wrap.style.setProperty('--table-edge-height', `${height}px`)
      if (startTh) {
        const left = Math.max(0, startTh.getBoundingClientRect().right - elRect.left)
        wrap.style.setProperty('--table-start-edge', `${left}px`)
      }
      if (endTh) {
        const right = Math.max(0, elRect.right - endTh.getBoundingClientRect().left)
        wrap.style.setProperty('--table-end-edge', `${right}px`)
      }
    }
    const read = () => {
      const next = el.clientWidth
      if (next !== previous) {
        previous = next
        setWidth(next)
      }
      updateScroll()
      updateEdges()
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    if (table) observer.observe(table)
    if (startTh) observer.observe(startTh)
    if (endTh) observer.observe(endTh)
    el.addEventListener('scroll', updateScroll, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', updateScroll)
    }
  }, [active, contentIds, overrides, startEdgeId, endEdgeId])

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
  return { wrapRef, ref, width, content }
}
