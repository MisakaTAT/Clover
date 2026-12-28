import type { ComponentProps } from 'react'
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { cn } from '@/shared/lib/utils'
import { Tabs, TabsContent, TabsList as BaseTabsList, TabsTrigger as BaseTabsTrigger } from '@/shared/ui/tabs'

function TabsList({ className, variant = 'default', children, ...props }: ComponentProps<typeof BaseTabsList>) {
  return (
    <BaseTabsList
      variant={variant}
      className={cn('relative isolate', variant === 'line' && 'p-0 py-[3px]', className)}
      {...props}
    >
      {children}
      <TabsPrimitive.Indicator
        data-slot="tabs-indicator"
        className={cn(
          'pointer-events-none absolute -z-10',
          variant === 'line'
            ? 'bg-primary group-data-horizontal/tabs:bottom-0 group-data-horizontal/tabs:h-0.5 group-data-vertical/tabs:right-0 group-data-vertical/tabs:w-0.5'
            : 'rounded-md border border-transparent bg-background shadow-sm dark:border-input dark:bg-input/30'
        )}
      />
    </BaseTabsList>
  )
}

function TabsTrigger({ className, ...props }: ComponentProps<typeof BaseTabsTrigger>) {
  return (
    <BaseTabsTrigger
      className={cn(
        'transition-colors group-data-[variant=line]/tabs-list:border-x-0 after:hidden data-active:bg-transparent group-data-[variant=default]/tabs-list:data-active:shadow-none dark:data-active:border-transparent dark:data-active:bg-transparent',
        className
      )}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
