import type { LucideIcon } from 'lucide-react'

export interface Command {
  id: string
  kind: 'navigation' | 'environment' | 'action'
  title: string
  icon: LucideIcon
  aliases?: string[]
  keywords: string
  context?: string
  execute: () => void
}
