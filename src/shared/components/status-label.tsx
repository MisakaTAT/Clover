import type { ReactNode } from 'react'
import { toneDotColor, type BadgeTone } from '@/shared/styles/variants'

export function StatusLabel({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs leading-none text-muted-foreground tabular-nums">
      <span aria-hidden className={toneDotColor({ tone, className: 'size-1.5 shrink-0 rounded-full' })} />
      {children}
    </span>
  )
}
