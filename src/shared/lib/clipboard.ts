import { useEffect, useRef, useState } from 'react'
import { readText as tauriReadText, writeText as tauriWriteText } from '@tauri-apps/plugin-clipboard-manager'
import { toast } from '@/shared/components/toast'
import { toastAppError } from '@/shared/lib/errors'

function hasTauriInvoke(): boolean {
  const internals = (window as { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__
  return typeof internals?.invoke === 'function'
}

export async function writeClipboardText(text: string): Promise<void> {
  if (hasTauriInvoke()) {
    await tauriWriteText(text)
    return
  }
  await navigator.clipboard.writeText(text)
}

export async function readClipboardText(): Promise<string> {
  if (hasTauriInvoke()) {
    return await tauriReadText()
  }
  return await navigator.clipboard.readText()
}

export async function copyText(text: string, successMessage?: string): Promise<boolean> {
  try {
    await writeClipboardText(text)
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
