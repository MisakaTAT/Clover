import { cva } from 'class-variance-authority'

export const statusButton = cva(
  'inline-flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      tone: {
        neutral:
          'bg-muted text-muted-foreground hover:bg-foreground/10 hover:text-foreground data-popup-open:bg-foreground/10 data-popup-open:text-foreground',
        busy: 'bg-primary/8 text-primary hover:bg-primary/15 data-popup-open:bg-primary/15',
        warning: 'bg-warning/10 text-warning-foreground hover:bg-warning/15',
        error: 'bg-destructive/10 text-destructive hover:bg-destructive/15 data-popup-open:bg-destructive/15',
        success: 'bg-success/10 text-success-foreground hover:bg-success/15 data-popup-open:bg-success/15',
        link: 'bg-info/10 text-info-foreground hover:bg-info/15',
      },
    },
    defaultVariants: { tone: 'neutral' },
  }
)
