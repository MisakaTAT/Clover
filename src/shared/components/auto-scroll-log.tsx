import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { cn } from '@/shared/lib/utils'

type AutoScrollLogProps = Pick<ComponentProps<'pre'>, 'className' | 'aria-label' | 'tabIndex'> & { text: string }

export function AutoScrollLog({ text, className, ...props }: AutoScrollLogProps) {
  const viewport = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    const el = viewport.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <pre
      {...props}
      role="log"
      ref={viewport}
      className={cn(
        'overflow-auto font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap select-text',
        className
      )}
      onScroll={({ currentTarget: el }) => {
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8
      }}
    >
      {text}
    </pre>
  )
}
