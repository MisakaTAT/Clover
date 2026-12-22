import { cva, type VariantProps } from 'class-variance-authority'
import type { EnvironmentConnection_Serialize } from '@/types/app-bindings'

export const fullScreenDialogContent =
  'flex! fixed! inset-0! top-0! left-0! h-dvh max-h-dvh w-full max-w-full translate-x-0! translate-y-0! flex-col gap-0 overflow-hidden rounded-none border-0 p-0 shadow-none sm:max-w-full'

export const modalDialogContent = 'flex! min-w-md flex-col gap-0 overflow-hidden p-0'

export const toneBadge = cva('', {
  variants: {
    tone: {
      success: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
      danger: 'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-400',
      warning: 'border-yellow-500/30 bg-yellow-500/10 text-yellow-800 dark:text-yellow-400',
      info: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400',
      pending: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400',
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
      success: 'text-emerald-700 dark:text-emerald-400',
      danger: 'text-red-700 dark:text-red-400',
      warning: 'text-amber-700 dark:text-amber-400',
      info: 'text-sky-700 dark:text-sky-400',
      pending: 'text-amber-700 dark:text-amber-400',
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
} as const satisfies Record<EnvironmentConnection_Serialize['kind'], BadgeTone>

export const toneDotColor = cva('', {
  variants: {
    tone: {
      success: 'bg-emerald-500',
      danger: 'bg-red-500',
      warning: 'bg-yellow-500',
      info: 'bg-sky-500',
      pending: 'bg-amber-500',
      violet: 'bg-violet-500',
      muted: 'bg-muted-foreground/50',
    },
  },
  defaultVariants: { tone: 'muted' },
})

export const siderNavButton = cva('h-10 w-full rounded-lg p-2.5 [&_svg]:size-5', {
  variants: {
    active: {
      true: 'bg-primary/10 font-medium text-primary hover:bg-primary/15 hover:text-primary dark:bg-primary/15 dark:hover:bg-primary/20',
      false: 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
    },
    disabled: {
      true: 'opacity-30',
      false: '',
    },
  },
  defaultVariants: { active: false, disabled: false },
})
