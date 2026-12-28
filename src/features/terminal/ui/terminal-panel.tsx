import { LoadingState } from '@/shared/components/loading-state'
import { lazy, Suspense } from 'react'
import type { TerminalProps } from '@/features/terminal/ui/terminal'

// xterm 和一堆 addon 只在打开终端时才需要
const Terminal = lazy(() => import('@/features/terminal/ui/terminal'))

export default function TerminalPanel(props: TerminalProps) {
  return (
    <div className="relative h-full overflow-hidden bg-background">
      <Suspense fallback={<LoadingState />}>
        <Terminal key={props.envId + ':' + (props.containerId ?? '')} {...props} />
      </Suspense>
    </div>
  )
}
