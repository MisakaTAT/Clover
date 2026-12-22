import { LoadingState } from '@/shared/components/loading-state'
import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

interface PageShellProps {
  children: ReactNode
}

export function PageShell({ children }: PageShellProps) {
  return <div className="flex h-full min-h-0 flex-1 flex-col bg-background">{children}</div>
}

interface PageContentProps extends PageShellProps {
  className?: string
  loading?: boolean
  bleed?: boolean
  padded?: boolean
  scrollable?: boolean
  innerClassName?: string
}

export function PageContent({
  children,
  loading = false,
  bleed = false,
  padded = !bleed,
  scrollable = true,
  className,
  innerClassName,
}: PageContentProps) {
  return (
    <div
      className={cn(
        'min-h-0 flex-1',
        bleed && 'flex flex-col',
        bleed || !scrollable ? 'overflow-hidden' : 'overflow-y-auto',
        padded && 'px-4 py-4',
        className
      )}
    >
      {loading ? <LoadingState /> : innerClassName ? <div className={innerClassName}>{children}</div> : children}
    </div>
  )
}
