import { useCallback, useLayoutEffect, useRef } from 'react'
import { usePageParams } from '@/shared/hooks/use-page-params'

// A virtual table scrolls inside the page. Regular card lists scroll the page itself.
export function useListPosition(ready: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const params = usePageParams()
  function viewport() {
    return ref.current?.querySelector<HTMLDivElement>('[data-table-viewport]') ?? ref.current
  }
  useLayoutEffect(() => {
    if (!ready || restored.current) return
    const el = viewport()
    if (!el) return
    restored.current = true
    const offset = Number(params.get('scroll'))
    if (Number.isFinite(offset) && offset > 0) el.scrollTop = offset
  }, [ready, params])
  const offset = useCallback(() => Math.round(viewport()?.scrollTop ?? 0), [])
  function capture(filters: URLSearchParams) {
    const top = offset()
    if (top) filters.set('scroll', String(top))
    else filters.delete('scroll')
  }
  return { ref, capture, offset }
}
