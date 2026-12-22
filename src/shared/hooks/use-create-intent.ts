import { useEffect, useRef } from 'react'
import { usePageParam } from '@/shared/hooks/use-page-params'

// Consume the intent once, preserving the current tab, search and other filters.
export function useCreateIntent(open: () => void, value = '1') {
  const [intent, setIntent] = usePageParam('new')
  const consumed = useRef(false)
  useEffect(() => {
    if (intent !== value) {
      consumed.current = false
      return
    }
    if (consumed.current) return
    consumed.current = true
    setIntent('')
    open()
  }, [intent, setIntent, open, value])
}
