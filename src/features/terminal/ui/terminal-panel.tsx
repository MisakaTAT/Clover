import { LoadingState } from '@/shared/components/loading-state'
import { lazy, Suspense } from 'react'

// xterm 和一堆 addon 只在打开终端时才需要
const Terminal = lazy(() => import('@/features/terminal/ui/terminal'))

export default function TerminalPanel({ envId, containerId }: { envId: string; containerId?: string }) {
  return (
    <div className="relative h-full overflow-hidden bg-card">
      <Suspense fallback={<LoadingState />}>
        <Terminal key={envId + ':' + (containerId ?? '')} envId={envId} containerId={containerId} />
      </Suspense>
    </div>
  )
}
