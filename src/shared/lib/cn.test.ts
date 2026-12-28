import { expect, it } from 'vitest'
import { cn } from 'cn'

it('treats custom 2xs and compact font-size tokens as font sizes rather than text colors', () => {
  expect(cn('text-compact', 'text-sidebar-foreground')).toBe('text-compact text-sidebar-foreground')
  expect(cn('text-sidebar-foreground', 'text-compact')).toBe('text-sidebar-foreground text-compact')
  expect(cn('text-sm text-foreground', 'h-8 text-compact')).toBe('text-foreground h-8 text-compact')
  expect(cn('text-xs text-secondary-foreground', 'px-1.5 text-2xs')).toBe('text-secondary-foreground px-1.5 text-2xs')
  expect(cn('text-xs text-muted-foreground sm:text-compact')).toBe('text-xs text-muted-foreground sm:text-compact')
})
