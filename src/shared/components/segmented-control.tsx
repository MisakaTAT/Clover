import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

interface SegmentedControlProps<T extends string> {
  'aria-label': string
  options: readonly { value: T; label: ReactNode }[]
  value: T
  onValueChange: (value: T) => void
  disabled?: boolean
  className?: string
}

interface IndicatorRect {
  left: number
  top: number
  width: number
  height: number
  animate: boolean
}

export function SegmentedControl<T extends string>({
  'aria-label': label,
  options,
  value,
  onValueChange,
  disabled,
  className,
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonsRef = useRef(new Map<T, HTMLButtonElement>())
  const prevValueRef = useRef(value)
  const [indicator, setIndicator] = useState<IndicatorRect | null>(null)

  useLayoutEffect(() => {
    const measure = (animate: boolean) => {
      const button = buttonsRef.current.get(value)
      if (!button || !button.offsetWidth || !button.offsetHeight) {
        setIndicator(null)
        return
      }
      const next: IndicatorRect = {
        left: button.offsetLeft,
        top: button.offsetTop,
        width: button.offsetWidth,
        height: button.offsetHeight,
        animate,
      }
      setIndicator((prev) =>
        prev &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next
      )
    }

    const valueChanged = prevValueRef.current !== value
    prevValueRef.current = value
    measure(valueChanged)

    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => measure(false))
    observer.observe(container)
    return () => observer.disconnect()
  }, [value, options])

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={label}
      className={cn(
        'relative isolate inline-flex max-w-full flex-wrap rounded-lg bg-muted p-0.5 dark:bg-black/25 dark:ring-1 dark:ring-white/[0.06]',
        className
      )}
    >
      {indicator && (
        <span
          aria-hidden
          data-slot="segmented-indicator"
          style={{
            left: indicator.left,
            top: indicator.top,
            width: indicator.width,
            height: indicator.height,
          }}
          className={cn(
            'pointer-events-none absolute -z-10 rounded-md bg-card shadow-xs ring-1 ring-border/60 dark:bg-secondary dark:ring-white/10',
            indicator.animate &&
              'motion-safe:transition-[left,top,width,height] motion-safe:duration-[170ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]'
          )}
        />
      )}
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            ref={(node) => {
              if (node) buttonsRef.current.set(option.value, node)
              else buttonsRef.current.delete(option.value)
            }}
            type="button"
            key={option.value}
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => {
              if (!selected) onValueChange(option.value)
            }}
            className={cn(
              'inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 @md:px-2.5',
              selected
                ? indicator
                  ? 'text-foreground'
                  : 'bg-card text-foreground shadow-xs ring-1 ring-border/60 dark:bg-secondary dark:ring-white/10'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
