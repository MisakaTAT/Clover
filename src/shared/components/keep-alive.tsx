import { useState } from 'react'

import { cn } from '@/shared/lib/utils'

interface KeepAliveProps {
  show: boolean
  children: React.ReactNode
  className?: string
  lazy?: boolean
}

export function KeepAlive({ show, children, className, lazy = false }: KeepAliveProps) {
  const [hasMounted, setHasMounted] = useState(() => !lazy || show)

  if (!hasMounted) {
    if (lazy && !show) return null
    setHasMounted(true)
  }

  return (
    <div className={cn(className, !show && 'hidden')} aria-hidden={!show}>
      {children}
    </div>
  )
}
