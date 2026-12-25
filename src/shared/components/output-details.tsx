import { Details } from '@/shared/components/expandable'
import type { ReactNode } from 'react'
import { ChevronDown, Terminal } from 'lucide-react'
import { cn } from '@/shared/lib/utils'

interface OutputDetailsProps {
  label: string
  output: string
  failed: boolean
  time?: string
  action?: ReactNode
}

export function OutputDetails({ label, output, failed, time, action }: OutputDetailsProps) {
  return (
    <Details
      className={cn(
        'motion-enter group mt-2.5 rounded-md text-xs',
        failed ? 'bg-destructive/5 text-red-700 dark:text-red-400' : 'bg-surface-subtle/60 text-muted-foreground'
      )}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2.5 py-1.5 transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Terminal aria-hidden className="size-3.5 shrink-0" />
        <span className="shrink-0 font-medium">{label}</span>
        <span
          aria-hidden
          className={cn('truncate border-l border-current/25 pl-2.5 group-open:hidden', !failed && 'font-mono')}
        >
          {output}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {time && <time className="text-muted-foreground tabular-nums">{time}</time>}
          <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="flex items-start gap-2 border-t border-current/10 px-2.5 py-2">
        <pre
          className={cn(
            'max-h-40 min-w-0 flex-1 overflow-auto leading-5 wrap-anywhere whitespace-pre-wrap select-text',
            failed ? 'font-sans' : 'font-mono text-foreground'
          )}
        >
          {output}
        </pre>
        {action}
      </div>
    </Details>
  )
}
