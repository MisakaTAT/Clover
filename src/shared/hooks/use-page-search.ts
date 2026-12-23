import { useEffect, useState } from 'react'
import { useLocation } from 'wouter'
import { usePageParam } from '@/shared/hooks/use-page-params'

// Keep local filtering responsive and update the URL after the user pauses typing.
export function usePageSearch() {
  const [location] = useLocation()
  const [query, writeQuery] = usePageParam('q')
  const [draft, setDraft] = useState(query)
  useEffect(() => setDraft(query), [location, query])
  useEffect(() => {
    if (draft === query) return
    const timeout = window.setTimeout(() => writeQuery(draft), 150)
    return () => window.clearTimeout(timeout)
  }, [draft, query, writeQuery])
  const set = (value: string) => setDraft(value)
  return [draft, set] as const
}
