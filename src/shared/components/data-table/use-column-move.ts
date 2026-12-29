import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'

interface ColumnDrag {
  pointerId: number
  source: HTMLElement
  target: HTMLElement
  list: HTMLElement
  y: number
  frame?: number
}

function preview(drag: ColumnDrag) {
  const { list, source, y } = drag
  if (drag.frame !== undefined) cancelAnimationFrame(drag.frame)
  const bounds = list.getBoundingClientRect()
  const step = y < bounds.top + 16 ? -8 : y > bounds.bottom - 16 ? 8 : 0
  if (step) {
    const previous = list.scrollTop
    list.scrollTop += step
    if (list.scrollTop !== previous) drag.frame = requestAnimationFrame(() => preview(drag))
  }

  const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-movable]'))
  const from = rows.indexOf(source)
  let to = from
  for (const [index, row] of rows.entries()) {
    const rect = row.getBoundingClientRect()
    const center = rect.top + rect.height / 2
    if (index < from && y <= center) {
      to = index
      break
    }
    if (index > from && y >= center) to = index
  }
  delete drag.target.dataset.drop
  drag.target = rows[to]
  if (to !== from) drag.target.dataset.drop = to < from ? 'above' : 'below'
}

export function useColumnMove(order: string[], onMove: (next: string[]) => void) {
  const drag = useRef<ColumnDrag | null>(null)

  function move(source: HTMLElement, target: HTMLElement) {
    const from = order.indexOf(source.dataset.movable!)
    const to = order.indexOf(target.dataset.movable!)
    if (from < 0 || to < 0 || from === to) return
    const next = [...order]
    next.splice(from, 1)
    next.splice(to, 0, order[from])
    onMove(next)
  }

  function cancel() {
    const current = drag.current
    if (!current) return
    drag.current = null
    if (current.frame !== undefined) cancelAnimationFrame(current.frame)
    delete current.target.dataset.drop
    delete current.source.dataset.moving
  }

  useEffect(() => cancel, [])

  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (!event.isPrimary || event.button !== 0 || drag.current) return
      const handle = event.currentTarget
      const source = handle.closest<HTMLElement>('[data-movable]')!
      handle.focus({ preventScroll: true })
      handle.setPointerCapture(event.pointerId)
      source.dataset.moving = ''
      drag.current = {
        source,
        target: source,
        list: source.parentElement!,
        pointerId: event.pointerId,
        y: event.clientY,
      }
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const current = drag.current
      if (!current || current.pointerId !== event.pointerId) return
      current.y = event.clientY
      preview(current)
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      const current = drag.current
      if (!current || current.pointerId !== event.pointerId) return
      cancel()
      move(current.source, current.target)
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key === 'Escape' && drag.current) {
        cancel()
      } else if (!drag.current && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const source = event.currentTarget.closest<HTMLElement>('[data-movable]')!
        const target = event.key === 'ArrowUp' ? source.previousElementSibling : source.nextElementSibling
        if (target instanceof HTMLElement && target.hasAttribute('data-movable')) {
          move(source, target)
          target.scrollIntoView({ block: 'nearest' })
        }
      } else return
      event.preventDefault()
      event.stopPropagation()
    },
  }
}
