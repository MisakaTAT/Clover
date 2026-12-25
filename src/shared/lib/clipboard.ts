import { useEffect, useRef, useState } from 'react'
import { toast } from '@/shared/components/toast'
import { toastAppError } from '@/shared/lib/errors'

export async function copyText(text: string, successMessage?: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    if (successMessage) toast.success(successMessage)
    return true
  } catch (error) {
    toastAppError(error)
    return false
  }
}

export function useCopyState(resetMs = 1500) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function copy(text: string, successMessage?: string) {
    if (await copyText(text, successMessage)) {
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), resetMs)
    }
  }
  return { copied, copy }
}
