import { cva, type VariantProps } from 'class-variance-authority'
import type { EnvironmentConnection } from '@/types/app-bindings'

export const fullScreenDialogContent =
  'flex! fixed! inset-0! top-0! left-0! h-dvh max-h-dvh w-full max-w-full translate-x-0! translate-y-0! flex-col gap-0 overflow-hidden rounded-none border-0 p-0 shadow-none sm:max-w-full'

export const modalDialogContent =
  'flex! min-w-md flex-col gap-0 overflow-hidden p-0 shadow-xl dark:shadow-2xl dark:shadow-black/50'

export const surfaceCard = 'rounded-xl border border-border bg-card text-card-foreground'

export const cardShell = 'gap-0 border border-border py-0 ring-0'

export const toneBadge = cva('', {
  variants: {
    tone: {
      success: 'border-success/25 bg-success/10 text-success-foreground',
      danger: 'border-destructive/25 bg-destructive/10 text-destructive',
      warning: 'border-warning/30 bg-warning/10 text-warning-foreground',
      info: 'border-info/25 bg-info/10 text-info-foreground',
      pending: 'border-warning/25 bg-warning/10 text-warning-foreground',
      violet: 'border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-400',
      muted: 'border-border bg-muted/60 text-muted-foreground',
    },
  },
  defaultVariants: { tone: 'muted' },
})

export type BadgeTone = NonNullable<VariantProps<typeof toneBadge>['tone']>

export const toneText = cva('text-xs font-medium', {
  variants: {
    tone: {
      success: 'text-success-foreground',
      danger: 'text-destructive',
      warning: 'text-warning-foreground',
      info: 'text-info-foreground',
      pending: 'text-warning-foreground',
      violet: 'text-violet-700 dark:text-violet-400',
      muted: 'text-muted-foreground',
    },
  },
  defaultVariants: { tone: 'muted' },
})

export const environmentTypeTone = {
  local: 'success',
  ssh: 'info',
  tcp_tls: 'pending',
} as const satisfies Record<EnvironmentConnection['kind'], BadgeTone>

export const toneDotColor = cva('', {
  variants: {
    tone: {
      success: 'bg-success',
      danger: 'bg-destructive',
      warning: 'bg-warning',
      info: 'bg-info',
      pending: 'bg-warning',
      violet: 'bg-violet-500',
      muted: 'bg-muted-foreground/50',
    },
  },
  defaultVariants: { tone: 'muted' },
})
