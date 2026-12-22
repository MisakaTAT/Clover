import { useEffect, useState } from 'react'

export function useStoredPreference(key: string, fallback = '') {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) ?? fallback
    } catch {
      return fallback
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, value)
    } catch {
      // Private browsing may restrict storage. Keep the in-memory selection.
    }
  }, [key, value])
  return [value, setValue] as const
}
