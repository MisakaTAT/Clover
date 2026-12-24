import { cva } from 'class-variance-authority'

export const statusButton = cva(
  'inline-flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium tabular-nums transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 data-popup-open:bg-muted [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      tone: {
        neutral: 'text-muted-foreground hover:text-foreground data-popup-open:text-foreground',
        busy: 'bg-primary/8 text-primary hover:bg-primary/15 data-popup-open:bg-primary/15',
        warning: 'bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400',
        error: 'bg-destructive/10 text-destructive hover:bg-destructive/15 data-popup-open:bg-destructive/15',
        success: 'text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400',
        link: 'text-sky-700 hover:bg-sky-500/10 dark:text-sky-400',
      },
    },
    defaultVariants: { tone: 'neutral' },
  }
)
