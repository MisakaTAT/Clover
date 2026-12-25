import { useEffect, useEffectEvent, useRef } from 'react'
import { usePageParam } from '@/shared/hooks/use-page-params'

// Consume once even under StrictMode, leaving search and other filters intact.
export function usePageIntent(key: string, open: (value: string) => void, expected?: string) {
  const [intent, setIntent] = usePageParam(key)
  const openIntent = useEffectEvent(open)
  const consumed = useRef('')
  useEffect(() => {
    if (!intent || (expected && intent !== expected)) {
      consumed.current = ''
      return
    }
    if (consumed.current === intent) return
    consumed.current = intent
    setIntent('')
    openIntent(intent)
  }, [intent, setIntent, expected])
}
