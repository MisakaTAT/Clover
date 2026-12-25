import { Collapsible } from '@base-ui/react/collapsible'
import { useRef, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'
import { prefersReducedMotion } from '@/shared/lib/motion'

// Measure natural content independently of the animated height.
function resizeBody(content: HTMLDivElement | null) {
  const body = content?.parentElement
  if (!content || !body) return
  const measure = () => {
    body.style.height = content.offsetHeight + 'px'
  }
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(content)
  return () => observer.disconnect()
}

export function AutoHeight({
  children,
  className,
  innerClassName,
  ...props
}: ComponentProps<'div'> & { innerClassName?: string }) {
  return (
    <div className={cn('min-h-0 overflow-auto', className)} {...props}>
      {/* Only the animated height should count toward the outer scroll range. */}
      <div className="auto-height overflow-y-clip">
        <div className={cn('flow-root', innerClassName)} ref={resizeBody}>
          {children}
        </div>
      </div>
    </div>
  )
}

export function Expandable({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <Collapsible.Root open={open} className="contents">
      <Collapsible.Panel className={cn('expandable', className)} inert={!open}>
        <div className="flow-root min-h-0 min-w-0">{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

// Keep native summary semantics and measure the actual collapsed height, including borders and padding.
export function Details({ children, className }: { children: ReactNode; className?: string }) {
  const running = useRef<Animation | null>(null)
  function toggle(event: MouseEvent<HTMLDetailsElement>) {
    const el = event.currentTarget
    if (!(event.target instanceof Element) || event.target.closest('summary') !== el.firstElementChild) return
    if (event.defaultPrevented || !el.animate || prefersReducedMotion()) return
    event.preventDefault()
    const from = el.offsetHeight
    const opening = !el.open || el.hasAttribute('data-closing')
    running.current?.cancel()
    el.toggleAttribute('data-closing', !opening)
    el.open = opening
    const to = el.offsetHeight
    el.open = true
    const animation = el.animate([{ height: from + 'px' }, { height: to + 'px' }], {
      duration: 170,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    })
    running.current = animation
    animation.onfinish = () => {
      if (running.current !== animation) return
      el.open = opening
      el.removeAttribute('data-closing')
      running.current = null
    }
  }
  return (
    <details className={cn('overflow-clip', className)} onClick={toggle}>
      {children}
    </details>
  )
}
