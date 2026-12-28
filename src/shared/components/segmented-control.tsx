import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

interface SegmentedControlProps<T extends string> {
  'aria-label': string
  options: readonly { value: T; label: ReactNode }[]
  value: T
  onValueChange: (value: T) => void
  disabled?: boolean
  className?: string
}

export function SegmentedControl<T extends string>({
  'aria-label': label,
  options,
  value,
  onValueChange,
  disabled,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'inline-flex max-w-full flex-wrap rounded-lg bg-muted p-0.5 dark:bg-black/25 dark:ring-1 dark:ring-white/[0.06]',
        className
      )}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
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
                ? 'bg-card text-foreground shadow-xs ring-1 ring-border/60 dark:bg-secondary dark:ring-white/10'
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
